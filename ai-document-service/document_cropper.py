import base64
import logging
import os
from pathlib import Path
from typing import Optional, Tuple

import cv2
import numpy as np
import pytesseract

logger = logging.getLogger("ai_document_cropper")

MODEL_PATH = Path(os.getenv("YOLO_MODEL_PATH", Path(__file__).parent / "models" / "document_seg.pt"))
_yolo_model = None
_yolo_is_custom = False


def get_yolo_model():
    """Lazy-load YOLOv8-Seg model (custom document_seg.pt if present, else yolov8n-seg.pt)."""
    global _yolo_model, _yolo_is_custom
    if _yolo_model is not None:
        return _yolo_model, _yolo_is_custom

    try:
        from ultralytics import YOLO

        if MODEL_PATH.exists():
            logger.info("Loading custom YOLOv8-Seg weights from %s", MODEL_PATH)
            _yolo_model = YOLO(str(MODEL_PATH))
            _yolo_is_custom = True
        else:
            logger.warning(
                "Custom weights not found at %s. Loading yolov8n-seg.pt with OpenCV boundary fallback.",
                MODEL_PATH,
            )
            _yolo_model = YOLO("yolov8n-seg.pt")
            _yolo_is_custom = False
    except Exception as exc:
        logger.warning("YOLO model load skipped (%s). Using OpenCV contour engine.", exc)
        _yolo_model = None
        _yolo_is_custom = False

    return _yolo_model, _yolo_is_custom


def order_points(pts: np.ndarray) -> np.ndarray:
    """Order 4 points consistently as [top-left, top-right, bottom-right, bottom-left]."""
    rect = np.zeros((4, 2), dtype="float32")
    s = pts.sum(axis=1)
    rect[0] = pts[np.argmin(s)]  # top-left
    rect[2] = pts[np.argmax(s)]  # bottom-right

    diff = np.diff(pts, axis=1)
    rect[1] = pts[np.argmin(diff)]  # top-right
    rect[3] = pts[np.argmax(diff)]  # bottom-left
    return rect


def extract_polygon_from_mask(mask: np.ndarray, orig_w: int, orig_h: int) -> Optional[np.ndarray]:
    """Extract ordered 4-corner polygon from a YOLOv8 binary segmentation mask."""
    resized = cv2.resize(mask.astype(np.uint8) * 255, (orig_w, orig_h), interpolation=cv2.INTER_NEAREST)
    contours, _ = cv2.findContours(resized, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    if not contours:
        return None

    largest = max(contours, key=cv2.contourArea)
    if cv2.contourArea(largest) < (orig_w * orig_h * 0.04):
        return None

    peri = cv2.arcLength(largest, True)
    approx = cv2.approxPolyDP(largest, 0.02 * peri, True)

    if len(approx) == 4:
        return order_points(approx.reshape(4, 2).astype("float32"))

    # Fallback for rounded or slightly occluded card corners
    rect = cv2.minAreaRect(largest)
    box = cv2.boxPoints(rect)
    return order_points(box.astype("float32"))


def extract_polygon_opencv_fallback(image: np.ndarray) -> Optional[np.ndarray]:
    """
    Multi-strategy OpenCV document boundary detector:
    Merges card edges & internal features (text, photo, QR, border) into a solid
    blob using morphological dilation/closing so white-on-white and laminated cards
    are reliably isolated, while rejecting outer tables, full sheets, and watermarks.
    """
    h, w = image.shape[:2]
    target_w = 640.0
    scale = target_w / max(1, w)
    small = cv2.resize(image, (int(target_w), max(1, int(h * scale))))
    sh, sw = small.shape[:2]
    total_area = float(sw * sh)

    gray = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY)
    # Use CLAHE before edge detection so faint laminated edges on white walls stand out
    clahe = cv2.createCLAHE(clipLimit=2.5, tileGridSize=(8, 8))
    enhanced_gray = clahe.apply(gray)
    blurred = cv2.GaussianBlur(enhanced_gray, (5, 5), 0)

    # Strategy A: Sensitive Canny + large closing/dilation to form solid card blob
    edged_sensitive = cv2.Canny(blurred, 25, 90)
    k_merge = cv2.getStructuringElement(cv2.MORPH_RECT, (17, 17))
    blob_canny = cv2.morphologyEx(edged_sensitive, cv2.MORPH_CLOSE, k_merge, iterations=2)

    # Strategy B: Sobel gradient magnitude + Otsu threshold + closing
    gx = cv2.Sobel(blurred, cv2.CV_32F, 1, 0, ksize=3)
    gy = cv2.Sobel(blurred, cv2.CV_32F, 0, 1, ksize=3)
    mag = cv2.magnitude(gx, gy)
    mag_u8 = np.clip((mag / (mag.max() + 1e-5)) * 255.0, 0, 255).astype(np.uint8)
    _, grad_bin = cv2.threshold(mag_u8, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    k_small = cv2.getStructuringElement(cv2.MORPH_RECT, (13, 13))
    blob_grad = cv2.morphologyEx(grad_bin, cv2.MORPH_CLOSE, k_small, iterations=2)

    candidates = []
    for binary in (blob_canny, blob_grad):
        cnts, _ = cv2.findContours(binary, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        for cnt in cnts:
            hull = cv2.convexHull(cnt)
            area = cv2.contourArea(hull)
            area_ratio = area / total_area
            if area_ratio < 0.05 or area_ratio > 0.85:
                continue

            rect = cv2.minAreaRect(hull)
            (cx, cy), (rw, rh), _ = rect
            if rw < 25 or rh < 25:
                continue

            box_area = rw * rh
            rectangularity = area / max(1.0, box_area)
            if rectangularity < 0.60:
                continue

            ar = max(rw, rh) / max(1.0, min(rw, rh))
            # Prefer CR80 ID card aspect ratio (~1.586) or A4 (~1.414)
            ar_score = 2.5 if (1.20 <= ar <= 2.05) else (1.0 if ar <= 2.6 else 0.3)
            dist_center = np.hypot((cx / sw) - 0.5, (cy / sh) - 0.5)
            center_score = max(0.2, 1.6 - dist_center * 2.0)

            score = area_ratio * rectangularity * ar_score * center_score
            candidates.append((score, hull, rect))

    if not candidates:
        return None

    candidates.sort(key=lambda item: item[0], reverse=True)
    _, best_hull, best_rect = candidates[0]

    peri = cv2.arcLength(best_hull, True)
    approx = cv2.approxPolyDP(best_hull, 0.025 * peri, True)
    if len(approx) == 4:
        pts = approx.reshape(4, 2).astype("float32") / scale
        return order_points(pts)

    box = cv2.boxPoints(best_rect).astype("float32") / scale
    return order_points(box)


def four_point_transform(image: np.ndarray, pts: np.ndarray) -> np.ndarray:
    """Flatten skewed/tilted document using dynamic Euclidean dimensions + perspective warp."""
    rect = order_points(pts)
    (tl, tr, br, bl) = rect

    width_a = np.linalg.norm(br - bl)
    width_b = np.linalg.norm(tr - tl)
    max_width = max(1, int(max(width_a, width_b)))

    height_a = np.linalg.norm(tr - br)
    height_b = np.linalg.norm(tl - bl)
    max_height = max(1, int(max(height_a, height_b)))

    dst = np.array(
        [
            [0, 0],
            [max_width - 1, 0],
            [max_width - 1, max_height - 1],
            [0, max_height - 1],
        ],
        dtype="float32",
    )

    matrix = cv2.getPerspectiveTransform(rect, dst)
    warped = cv2.warpPerspective(
        image,
        matrix,
        (max_width, max_height),
        flags=cv2.INTER_CUBIC,
        borderMode=cv2.BORDER_REPLICATE,
    )
    return warped


def correct_orientation(image: np.ndarray) -> Tuple[np.ndarray, int]:
    """Use Tesseract OSD to detect 90/180/270 degree rotation and rotate upright."""
    try:
        rgb = cv2.cvtColor(image, cv2.COLOR_BGR2RGB)
        osd = pytesseract.image_to_osd(rgb, output_type=pytesseract.Output.DICT)
        angle = int(osd.get("rotate", 0))
        if angle == 90:
            return cv2.rotate(image, cv2.ROTATE_90_CLOCKWISE), 90
        if angle == 180:
            return cv2.rotate(image, cv2.ROTATE_180), 180
        if angle == 270:
            return cv2.rotate(image, cv2.ROTATE_90_COUNTERCLOCKWISE), 270
    except Exception as exc:
        logger.debug("Tesseract OSD skipped: %s", exc)
    return image, 0


def deskew_by_text_lines(image: np.ndarray, max_angle: float = 10.0) -> np.ndarray:
    """
    Fine-tune deskew (-10 deg to +10 deg) using horizontal Sobel-Y edge
    projection variance so text lines and card borders become 100% horizontal.
    """
    h, w = image.shape[:2]
    small_w = 260
    scale = small_w / max(1, w)
    small = cv2.resize(image, (small_w, max(1, int(h * scale))))
    gray = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY)
    # Horizontal edges only (ignores solid photo/shadow blocks, locks onto text & card lines)
    sobel_y = np.abs(cv2.Sobel(gray, cv2.CV_32F, 0, 1, ksize=3))
    _, edge_bin = cv2.threshold(
        np.clip(sobel_y, 0, 255).astype(np.uint8), 35, 255, cv2.THRESH_BINARY
    )

    sh, sw = edge_bin.shape[:2]
    center = (sw / 2.0, sh / 2.0)
    best_angle = 0.0
    best_score = -1.0

    for angle in np.arange(-max_angle, max_angle + 0.25, 0.5):
        M = cv2.getRotationMatrix2D(center, float(angle), 1.0)
        rotated = cv2.warpAffine(edge_bin, M, (sw, sh), flags=cv2.INTER_NEAREST, borderValue=0)
        row_sums = np.sum(rotated, axis=1, dtype=np.float64)
        score = float(np.var(row_sums))
        if score > best_score:
            best_score = score
            best_angle = float(angle)

    if abs(best_angle) < 0.4:
        return image

    full_center = (w / 2.0, h / 2.0)
    M_full = cv2.getRotationMatrix2D(full_center, best_angle, 1.0)
    return cv2.warpAffine(
        image,
        M_full,
        (w, h),
        flags=cv2.INTER_CUBIC,
        borderMode=cv2.BORDER_REPLICATE,
    )


def tight_crop_deskewed(image: np.ndarray) -> np.ndarray:
    """
    After deskewing, tightly trim any remaining outer paper/shadow margins
    using dense edge-energy projection with a 2% safety margin.
    """
    h, w = image.shape[:2]
    small_w = 320
    scale = small_w / max(1, w)
    small = cv2.resize(image, (small_w, max(1, int(h * scale))))
    sh, sw = small.shape[:2]

    gray = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY)
    gx = np.abs(cv2.Sobel(gray, cv2.CV_32F, 1, 0, ksize=3))
    gy = np.abs(cv2.Sobel(gray, cv2.CV_32F, 0, 1, ksize=3))
    mag = gx + gy
    # Ignore faint paper grain (< 45)
    mag[mag < 45] = 0

    row_e = np.sum(mag, axis=1)
    col_e = np.sum(mag, axis=0)
    r_thresh = max(1.0, float(row_e.max()) * 0.08)
    c_thresh = max(1.0, float(col_e.max()) * 0.08)

    y_idx = np.where(row_e >= r_thresh)[0]
    x_idx = np.where(col_e >= c_thresh)[0]
    if len(y_idx) == 0 or len(x_idx) == 0:
        return image

    pad_y = max(2, int((y_idx[-1] - y_idx[0]) * 0.025))
    pad_x = max(2, int((x_idx[-1] - x_idx[0]) * 0.02))

    y1 = max(0, int((y_idx[0] - pad_y) / scale))
    y2 = min(h, int((y_idx[-1] + pad_y) / scale))
    x1 = max(0, int((x_idx[0] - pad_x) / scale))
    x2 = min(w, int((x_idx[-1] + pad_x) / scale))

    if (y2 - y1) < h * 0.35 or (x2 - x1) < w * 0.35:
        return image
    return image[y1:y2, x1:x2]


def apply_clahe_enhance(image: np.ndarray) -> np.ndarray:
    """Apply mild CLAHE contrast balancing on L-channel in LAB space to reduce glare."""
    lab = cv2.cvtColor(image, cv2.COLOR_BGR2LAB)
    l_ch, a_ch, b_ch = cv2.split(lab)
    clahe = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8))
    cl = clahe.apply(l_ch)
    merged = cv2.merge((cl, a_ch, b_ch))
    return cv2.cvtColor(merged, cv2.COLOR_LAB2BGR)


def process_document_bytes(image_bytes: bytes, enhance: bool = True) -> dict:
    """Full AI pipeline: YOLOv8-Seg -> 4-point perspective warp -> Tesseract OSD -> CLAHE."""
    np_arr = np.frombuffer(image_bytes, np.uint8)
    image = cv2.imdecode(np_arr, cv2.IMREAD_COLOR)
    if image is None:
        raise ValueError("Unable to decode uploaded image")

    orig_h, orig_w = image.shape[:2]
    pts = None
    method = "opencv-fallback"

    model, is_custom = get_yolo_model()
    if model is not None and is_custom:
        try:
            results = model.predict(image, conf=0.5, verbose=False)
            if results and results[0].masks is not None and len(results[0].masks.data) > 0:
                boxes = results[0].boxes
                best_idx = 0
                if boxes is not None and boxes.conf is not None and len(boxes.conf) > 0:
                    best_idx = int(boxes.conf.argmax().item())
                mask_tensor = results[0].masks.data[best_idx].cpu().numpy()
                pts = extract_polygon_from_mask(mask_tensor > 0.5, orig_w, orig_h)
                if pts is not None:
                    method = "yolov8-custom-seg"
        except Exception as exc:
            logger.warning("YOLO inference failed (%s), falling back to OpenCV.", exc)

    if pts is None:
        pts = extract_polygon_opencv_fallback(image)

    if pts is not None:
        cropped = four_point_transform(image, pts)
    else:
        cropped = image

    cropped, rotation_applied = correct_orientation(cropped)
    cropped = deskew_by_text_lines(cropped, max_angle=10.0)
    cropped = tight_crop_deskewed(cropped)

    if enhance:
        cropped = apply_clahe_enhance(cropped)

    ok, encoded = cv2.imencode(".jpg", cropped, [int(cv2.IMWRITE_JPEG_QUALITY), 94])
    if not ok:
        raise RuntimeError("Failed to encode cropped JPEG")

    b64 = base64.b64encode(encoded.tobytes()).decode("utf-8")
    out_h, out_w = cropped.shape[:2]

    return {
        "image_base64": b64,
        "width": out_w,
        "height": out_h,
        "rotation_applied": rotation_applied,
        "method": method,
    }
