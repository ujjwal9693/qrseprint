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
    Combines Canny + Adaptive Thresholding and scores candidate contours by
    rectangularity, ID-card/document aspect ratio, and centrality so it ignores
    outer tables, white sheets, and corner watermarks.
    """
    h, w = image.shape[:2]
    target_w = 640.0
    scale = target_w / max(1, w)
    small = cv2.resize(image, (int(target_w), max(1, int(h * scale))))
    sh, sw = small.shape[:2]
    total_area = float(sw * sh)

    gray = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY)
    blurred = cv2.GaussianBlur(gray, (5, 5), 0)

    # Strategy A: Canny edges
    edged = cv2.Canny(blurred, 35, 120)
    k_close = cv2.getStructuringElement(cv2.MORPH_RECT, (7, 7))
    closed_canny = cv2.morphologyEx(edged, cv2.MORPH_CLOSE, k_close, iterations=2)

    # Strategy B: Adaptive threshold (great for laminated/shadowed cards on white paper)
    adap = cv2.adaptiveThreshold(
        blurred, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY_INV, 25, 6
    )
    closed_adap = cv2.morphologyEx(adap, cv2.MORPH_CLOSE, k_close, iterations=2)

    candidates = []
    for binary in (closed_canny, closed_adap):
        cnts, _ = cv2.findContours(binary, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        for cnt in cnts:
            area = cv2.contourArea(cnt)
            area_ratio = area / total_area
            if area_ratio < 0.06 or area_ratio > 0.85:
                continue

            rect = cv2.minAreaRect(cnt)
            (cx, cy), (rw, rh), _ = rect
            if rw < 20 or rh < 20:
                continue

            box_area = rw * rh
            rectangularity = area / max(1.0, box_area)
            if rectangularity < 0.55:
                continue

            ar = max(rw, rh) / max(1.0, min(rw, rh))
            # Prefer CR80 ID card aspect ratio (~1.586) or A4 portrait (~1.414)
            ar_score = 2.0 if (1.25 <= ar <= 1.95) else (1.2 if ar <= 2.4 else 0.5)
            dist_center = np.hypot((cx / sw) - 0.5, (cy / sh) - 0.5)
            center_score = max(0.2, 1.5 - dist_center * 2.0)

            score = area_ratio * rectangularity * ar_score * center_score
            candidates.append((score, cnt, rect))

    if not candidates:
        return None

    candidates.sort(key=lambda item: item[0], reverse=True)
    _, best_cnt, best_rect = candidates[0]

    peri = cv2.arcLength(best_cnt, True)
    approx = cv2.approxPolyDP(best_cnt, 0.02 * peri, True)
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
