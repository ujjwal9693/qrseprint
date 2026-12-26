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


def extract_polygon_opencv_fallback(image: np.ndarray, card_preset: str = "aadhaar") -> Optional[np.ndarray]:
    """
    Multi-strategy OpenCV document boundary detector:
    Merges card edges & internal features (text, photo, QR, border) into a solid
    blob using morphological dilation/closing so white-on-white, laminated cards,
    and cards sitting on an A4 sheet/screenshot are reliably isolated.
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

    # Strategy A: Sensitive Canny + closing to form solid card blob
    edged_sensitive = cv2.Canny(blurred, 18, 75)
    k_merge = cv2.getStructuringElement(cv2.MORPH_RECT, (19, 19))
    blob_canny = cv2.morphologyEx(edged_sensitive, cv2.MORPH_CLOSE, k_merge, iterations=2)

    # Strategy B: Sobel gradient magnitude + Otsu threshold + closing
    gx = cv2.Sobel(blurred, cv2.CV_32F, 1, 0, ksize=3)
    gy = cv2.Sobel(blurred, cv2.CV_32F, 0, 1, ksize=3)
    mag = cv2.magnitude(gx, gy)
    mag_u8 = np.clip((mag / (mag.max() + 1e-5)) * 255.0, 0, 255).astype(np.uint8)
    _, grad_bin = cv2.threshold(mag_u8, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    k_small = cv2.getStructuringElement(cv2.MORPH_RECT, (11, 11))
    blob_grad = cv2.morphologyEx(grad_bin, cv2.MORPH_CLOSE, k_small, iterations=2)

    min_area_ratio = 0.015 if card_preset in ("aadhaar", "pan") else 0.04

    candidates = []
    for binary in (blob_canny, blob_grad):
        # RETR_LIST finds both outer cards AND cards sitting inside an A4 sheet/screenshot frame
        cnts, _ = cv2.findContours(binary, cv2.RETR_LIST, cv2.CHAIN_APPROX_SIMPLE)
        for cnt in cnts:
            hull = cv2.convexHull(cnt)
            area = cv2.contourArea(hull)
            area_ratio = area / total_area
            if area_ratio < min_area_ratio or area_ratio > 0.85:
                continue

            rect = cv2.minAreaRect(hull)
            (cx, cy), (rw, rh), _ = rect
            if rw < 25 or rh < 25:
                continue

            box_area = rw * rh
            rectangularity = area / max(1.0, box_area)
            if rectangularity < 0.60:
                continue

            # Measure internal edge density inside bounding box so a dense ID card beats a blank A4 sheet!
            bx, by, bw, bh = cv2.boundingRect(hull)
            roi_edges = edged_sensitive[by : by + bh, bx : bx + bw]
            edge_density = float(np.mean(roi_edges > 0)) if roi_edges.size > 0 else 0.0
            if edge_density < 0.015:
                continue

            ar = max(rw, rh) / max(1.0, min(rw, rh))
            # Prefer CR80 ID card aspect ratio (~1.586)
            ar_score = 3.0 if (1.35 <= ar <= 1.82) else (1.8 if (1.18 <= ar <= 2.10) else 0.4)
            dist_center = np.hypot((cx / sw) - 0.5, (cy / sh) - 0.5)
            center_score = max(0.2, 1.6 - dist_center * 2.0)

            # Cap edge_density at 0.09 so it filters out blank A4 sheets without letting
            # a smaller inner text-only box beat the full laminated card!
            density_boost = min(0.09, edge_density) * area_ratio
            score = density_boost * rectangularity * ar_score * center_score
            candidates.append((score, hull, rect))

    if not candidates:
        return None

    candidates.sort(key=lambda item: item[0], reverse=True)
    _, best_hull, best_rect = candidates[0]
    area = cv2.contourArea(best_hull)
    (_, _), (rw, rh), _ = best_rect
    rect_ratio = area / max(1.0, rw * rh)

    # Use clean rotated minAreaRect whenever the blob isn't already a crisp rectangle
    # so irregular text clusters never produce a skewed trapezoid.
    if rect_ratio < 0.93:
        box = cv2.boxPoints(best_rect).astype("float32") / scale
        pts = order_points(box)
        center = np.mean(pts, axis=0)
        pts = center + (pts - center) * 1.12
        pts[:, 0] = np.clip(pts[:, 0], 0, w - 1)
        pts[:, 1] = np.clip(pts[:, 1], 0, h - 1)
        return pts

    pts = hull_to_four_corners(best_hull, scale)
    center = np.mean(pts, axis=0)
    pts = center + (pts - center) * 1.03
    pts[:, 0] = np.clip(pts[:, 0], 0, w - 1)
    pts[:, 1] = np.clip(pts[:, 1], 0, h - 1)
    return pts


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
        conf = float(osd.get("orientation_conf", 0.0))
        # Ignore low-confidence 180-degree flips on bilingual/QR ID cards
        if angle == 180 and conf < 3.0:
            return image, 0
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
        borderMode=cv2.BORDER_CONSTANT,
        borderValue=(255, 255, 255),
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
    # Keep faint header/footer text edges (> 35) so top/bottom headers are never clipped
    mag[mag < 35] = 0

    row_e = np.sum(mag, axis=1)
    col_e = np.sum(mag, axis=0)
    r_thresh = max(1.0, float(row_e.max()) * 0.04)
    c_thresh = max(1.0, float(col_e.max()) * 0.04)

    y_idx = np.where(row_e >= r_thresh)[0]
    x_idx = np.where(col_e >= c_thresh)[0]
    if len(y_idx) == 0 or len(x_idx) == 0:
        return image

    pad_y = max(3, int((y_idx[-1] - y_idx[0]) * 0.035))
    pad_x = max(3, int((x_idx[-1] - x_idx[0]) * 0.03))

    y1 = max(0, int((y_idx[0] - pad_y) / scale))
    y2 = min(h, int((y_idx[-1] + pad_y) / scale))
    x1 = max(0, int((x_idx[0] - pad_x) / scale))
    x2 = min(w, int((x_idx[-1] + pad_x) / scale))

    if (y2 - y1) < h * 0.35 or (x2 - x1) < w * 0.35:
        return image
    return image[y1:y2, x1:x2]


def extract_dense_card_from_sheet(image: np.ndarray, card_preset: str = "aadhaar") -> np.ndarray:
    """
    If an ID card (aadhaar/pan) is sitting inside a large white A4 sheet or
    screenshot, thin 1px sheet borders are ignored via box-blurred edge density
    and the dense rectangular ID card cluster is isolated.
    """
    if card_preset not in ("aadhaar", "pan"):
        return image

    h, w = image.shape[:2]
    gray_full = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
    white_ratio = float(np.mean(gray_full > 210))
    # Only run sheet-zoom when the image is still a tall sheet or overwhelmingly blank (>68% white)
    if h <= w * 1.15 and white_ratio < 0.68:
        return image

    target_w = 640.0
    scale = target_w / max(1, w)
    small = cv2.resize(image, (int(target_w), max(1, int(h * scale))))
    sh, sw = small.shape[:2]
    total_area = float(sw * sh)

    gray = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY)
    ed = cv2.Canny(cv2.GaussianBlur(gray, (3, 3), 0), 30, 100)
    density = cv2.blur(ed, (25, 25))
    mask = (density > 20).astype(np.uint8) * 255

    cnts, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    best = None
    best_score = -1.0

    for cnt in cnts:
        area = cv2.contourArea(cnt)
        area_ratio = area / total_area
        if area_ratio < 0.008 or area_ratio > 0.55:
            continue

        x, y, bw, bh = cv2.boundingRect(cnt)
        if bw < 35 or bh < 25:
            continue

        ar = max(bw, bh) / max(1.0, min(bw, bh))
        # Reject wide UI header bars (ar > 2.35) and square icons
        if ar < 1.18 or ar > 2.35:
            continue

        rectangularity = area / max(1.0, float(bw * bh))
        if rectangularity < 0.52:
            continue

        roi_density = float(np.mean(density[y : y + bh, x : x + bw]))
        ar_score = 2.5 if (1.30 <= ar <= 1.95) else 1.2
        cx = (x + bw * 0.5) / sw
        cy = (y + bh * 0.5) / sh
        center_score = max(0.3, 1.5 - np.hypot(cx - 0.5, cy - 0.5) * 1.8)

        score = area_ratio * roi_density * rectangularity * ar_score * center_score
        if score > best_score:
            best_score = score
            best = (x, y, bw, bh)

    if best is None:
        return image

    bx, by, bw, bh = best
    if bw > sw * 0.85 and bh > sh * 0.85:
        return image

    pad_x = max(4, int(bw * 0.02))
    pad_y = max(4, int(bh * 0.02))
    x1 = max(0, int((bx - pad_x) / scale))
    y1 = max(0, int((by - pad_y) / scale))
    x2 = min(w, int((bx + bw + pad_x) / scale))
    y2 = min(h, int((by + bh + pad_y) / scale))
    if (x2 - x1) < 40 or (y2 - y1) < 30:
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


def split_card_by_vertical_borders(image: np.ndarray, side: str = "front") -> Optional[np.ndarray]:
    """
    Detects solid dark vertical border lines (common in e-Aadhaar / PAN cutouts)
    and drops leftover slivers from adjacent cards on the left or right.
    """
    h, w = image.shape[:2]
    small_w = 400
    scale = small_w / max(1, w)
    sh = max(1, int(h * scale))
    small = cv2.resize(image, (small_w, sh))
    gray = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY)

    # Find active vertical span [y1..y2] ignoring outer white margins
    row_dark = np.mean(gray < 180, axis=1)
    active_rows = np.where(row_dark > 0.02)[0]
    if len(active_rows) < sh * 0.35:
        return None
    y1, y2 = int(active_rows[0]), int(active_rows[-1])
    active_h = max(1, y2 - y1 + 1)

    # 3px horizontal neighborhood min so thin 1px borders aren't lost to downscaling
    sub = gray[y1 : y2 + 1, :]
    padded = np.pad(sub, ((0, 0), (1, 1)), mode="edge")
    min3 = np.minimum(padded[:, :-2], np.minimum(padded[:, 1:-1], padded[:, 2:]))
    col_line_ratio = np.sum(min3 < 170, axis=0) / float(active_h)

    v_lines = []
    for x in range(1, small_w - 1):
        if col_line_ratio[x] > 0.76:
            if not v_lines or x - v_lines[-1]["end"] > 5:
                v_lines.append({"start": x, "end": x, "peak": float(col_line_ratio[x]), "center": x})
            else:
                last = v_lines[-1]
                last["end"] = x
                if col_line_ratio[x] > last["peak"]:
                    last["peak"] = float(col_line_ratio[x])
                    last["center"] = x

    thin_lines = [l for l in v_lines if (l["end"] - l["start"]) <= 8]
    if not thin_lines:
        return None

    x1_px, x2_px = 0, small_w - 1
    if len(thin_lines) >= 2:
        spans = []
        for i in range(len(thin_lines) - 1):
            l_x = thin_lines[i]["center"]
            r_x = thin_lines[i + 1]["center"]
            if (r_x - l_x) >= small_w * 0.32:
                spans.append((l_x, r_x, r_x - l_x))
        if spans:
            if len(spans) >= 2:
                chosen = spans[-1] if side == "back" else spans[0]
            else:
                chosen = max(spans, key=lambda s: s[2])
            x1_px, x2_px = chosen[0], chosen[1]
        else:
            # Handle outer border + inner sliver splitter
            left_split = next((l["center"] for l in thin_lines if small_w * 0.05 < l["center"] < small_w * 0.40), None)
            right_split = next((l["center"] for l in reversed(thin_lines) if small_w * 0.60 < l["center"] < small_w * 0.95), None)
            if left_split and side == "back":
                x1_px = left_split
            elif right_split and side == "front":
                x2_px = right_split
            elif left_split:
                x1_px = left_split
            elif right_split:
                x2_px = right_split
            else:
                return None
    else:
        cx = thin_lines[0]["center"]
        if small_w * 0.06 < cx < small_w * 0.40:
            x1_px = cx
        elif small_w * 0.60 < cx < small_w * 0.94:
            x2_px = cx
        else:
            return None

    if (x2_px - x1_px) < small_w * 0.42:
        return None

    rx1 = max(0, int(x1_px / scale))
    rx2 = min(w, int(x2_px / scale))
    ry1 = max(0, int(y1 / scale))
    ry2 = min(h, int((y2 + 1) / scale))
    out_w = rx2 - rx1
    out_h = ry2 - ry1
    # Reject tall portrait sheets/screenshots (e.g. A4 page with a small card inside)
    if out_h > out_w * 1.25:
        return None
    # Reject mostly blank white sheets (low content density)
    crop_gray = cv2.cvtColor(image[ry1:ry2, rx1:rx2], cv2.COLOR_BGR2GRAY)
    if float(np.mean(crop_gray > 235)) > 0.72:
        return None
    return image[ry1:ry2, rx1:rx2]


def hull_to_four_corners(hull: np.ndarray, scale: float) -> np.ndarray:
    """
    Extracts the 4 true perspective corners [TL, TR, BR, BL] of a tilted/trapezoid
    card from its convex hull by sweeping approxPolyDP epsilon, falling back to
    extreme corner projection or minAreaRect.
    """
    peri = cv2.arcLength(hull, True)
    for factor in (0.015, 0.02, 0.025, 0.03, 0.035, 0.04, 0.05, 0.06):
        approx = cv2.approxPolyDP(hull, factor * peri, True)
        if len(approx) == 4:
            pts = approx.reshape(4, 2).astype("float32") / scale
            return order_points(pts)

    # Fallback: pick the 4 extreme corners of the convex hull
    pts_all = hull.reshape(-1, 2).astype("float32")
    if len(pts_all) >= 4:
        s = pts_all.sum(axis=1)
        d = np.diff(pts_all, axis=1).reshape(-1)
        corners = np.array(
            [
                pts_all[np.argmin(s)],
                pts_all[np.argmin(d)],
                pts_all[np.argmax(s)],
                pts_all[np.argmax(d)],
            ],
            dtype="float32",
        ) / scale
        return order_points(corners)

    rect = cv2.minAreaRect(hull)
    box = cv2.boxPoints(rect).astype("float32") / scale
    return order_points(box)


def detect_pan_card_quad(image: np.ndarray) -> Optional[np.ndarray]:
    """
    PAN Card specific detector: locates the sky-blue/cyan PAN core and expands
    to connected non-green card pixels (including the warm-tinted left photo/name
    side and white QR region) so patterned green/dark/wooden backgrounds are excluded.
    """
    h, w = image.shape[:2]
    target_w = 480.0
    scale = target_w / max(1, w)
    small = cv2.resize(image, (int(target_w), max(1, int(h * scale))))
    sh, sw = small.shape[:2]

    b, g, r = cv2.split(small)
    b_i = b.astype(np.int16)
    g_i = g.astype(np.int16)
    r_i = r.astype(np.int16)

    # 1. Sky-blue / cyan PAN card seed
    pan_blue = (b_i > r_i + 6) & (b_i >= g_i - 16) & (b_i > 82)
    # 2. All non-green, sufficiently bright card pixels (captures left photo/header + QR + blue body)
    not_green_bg = (g_i - np.maximum(r_i, b_i)) < 18
    bright_enough = ((r_i + g_i + b_i) // 3) > 75
    card_candidate = (not_green_bg & bright_enough) | pan_blue

    cand_mask = (card_candidate.astype(np.uint8)) * 255
    k_close = cv2.getStructuringElement(cv2.MORPH_RECT, (15, 15))
    cand_mask = cv2.morphologyEx(cand_mask, cv2.MORPH_CLOSE, k_close, iterations=1)
    k_open = cv2.getStructuringElement(cv2.MORPH_RECT, (7, 7))
    cand_mask = cv2.morphologyEx(cand_mask, cv2.MORPH_OPEN, k_open, iterations=1)

    num_labels, labels, stats, _ = cv2.connectedComponentsWithStats(cand_mask, connectivity=8)
    best_label = -1
    best_blue_overlap = 0
    for lbl in range(1, num_labels):
        area = int(stats[lbl, cv2.CC_STAT_AREA])
        if area < sw * sh * 0.12:
            continue
        overlap = int(np.sum((labels == lbl) & pan_blue))
        if overlap > best_blue_overlap:
            best_blue_overlap = overlap
            best_label = lbl

    if best_label < 1 or best_blue_overlap < sw * sh * 0.04:
        return None

    selected = ((labels == best_label).astype(np.uint8)) * 255
    cnts, _ = cv2.findContours(selected, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    if not cnts:
        return None

    largest = max(cnts, key=cv2.contourArea)
    hull = cv2.convexHull(largest)
    pts = hull_to_four_corners(hull, scale)
    center = np.mean(pts, axis=0)
    pts = center + (pts - center) * 1.03
    pts[:, 0] = np.clip(pts[:, 0], 0, w - 1)
    pts[:, 1] = np.clip(pts[:, 1], 0, h - 1)
    return pts


def process_document_bytes(
    image_bytes: bytes, enhance: bool = True, side: str = "front", card_preset: str = "aadhaar"
) -> dict:
    """Full AI pipeline: PAN/Border Split / YOLOv8-Seg -> Perspective Warp -> OSD -> CLAHE."""
    np_arr = np.frombuffer(image_bytes, np.uint8)
    image = cv2.imdecode(np_arr, cv2.IMREAD_COLOR)
    if image is None:
        raise ValueError("Unable to decode uploaded image")

    # PAN Card specific sky-blue + QR region detector
    if card_preset == "pan":
        pan_pts = detect_pan_card_quad(image)
        if pan_pts is not None:
            cropped = four_point_transform(image, pan_pts)
            cropped, rotation_applied = correct_orientation(cropped)
            cropped = deskew_by_text_lines(cropped, max_angle=10.0)
            # Trim any remaining outer green/brown border rows/cols gently
            b_c, g_c, r_c = cv2.split(cropped)
            is_card_px = ((g_c.astype(np.int16) - np.maximum(r_c.astype(np.int16), b_c.astype(np.int16))) < 18) & (
                ((r_c.astype(np.int16) + g_c.astype(np.int16) + b_c.astype(np.int16)) // 3) > 75
            )
            row_card_ratio = np.mean(is_card_px, axis=1)
            col_card_ratio = np.mean(is_card_px, axis=0)
            valid_r = np.where(row_card_ratio > 0.35)[0]
            valid_c = np.where(col_card_ratio > 0.35)[0]
            if len(valid_r) > cropped.shape[0] * 0.45 and len(valid_c) > cropped.shape[1] * 0.45:
                cropped = cropped[valid_r[0] : valid_r[-1] + 1, valid_c[0] : valid_c[-1] + 1]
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
                "method": "pan-color-perspective",
            }

    # Check first if this is a flat/e-Aadhaar cutout with a solid vertical border & leftover sliver
    split_crop = split_card_by_vertical_borders(image, side=side)
    if split_crop is not None:
        cropped = split_crop
        method = "border-sliver-split"
        cropped, rotation_applied = correct_orientation(cropped)
        cropped = deskew_by_text_lines(cropped, max_angle=6.0)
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
        pts = extract_polygon_opencv_fallback(image, card_preset=card_preset)

    if pts is not None:
        cropped = four_point_transform(image, pts)
    else:
        cropped = image

    cropped = extract_dense_card_from_sheet(cropped, card_preset=card_preset)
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
