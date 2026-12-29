import difflib
import io
import json
import os
import tempfile
import zipfile
from datetime import datetime
from typing import List, Optional, Tuple

import pymupdf as fitz
import numpy as np
import openpyxl
import pikepdf
from docx import Document as DocxDocument
from PIL import Image
from pptx import Presentation
from pptx.util import Inches
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from vision import _decode_image_bgr, _encode_png, warp_and_enhance_card


def _parse_page_indices(spec: str, total_pages: int) -> List[int]:
    if not spec or spec.strip().lower() == "all":
        return list(range(total_pages))
    chosen = set()
    for part in spec.split(","):
        t = part.strip()
        if not t:
            continue
        if "-" in t:
            bits = t.split("-", 1)
            try:
                a = max(1, min(total_pages, int(bits[0].strip())))
                b = max(1, min(total_pages, int(bits[1].strip())))
                for p in range(min(a, b), max(a, b) + 1):
                    chosen.add(p - 1)
            except ValueError:
                continue
        else:
            try:
                p = int(t)
                if 1 <= p <= total_pages:
                    chosen.add(p - 1)
            except ValueError:
                continue
    return sorted(chosen)


def merge_pdfs(pdf_bytes_list: List[bytes]) -> Tuple[bytes, str, str]:
    out = fitz.open()
    for raw in pdf_bytes_list:
        src = fitz.open(stream=raw, filetype="pdf")
        out.insert_pdf(src)
        src.close()
    data = out.tobytes(garbage=3, deflate=True)
    out.close()
    return data, "application/pdf", "Merged_NearbyPrint.pdf"


def split_or_extract_pdf(
    pdf_bytes: bytes, mode: str = "extract", page_range: str = "1-1"
) -> Tuple[bytes, str, str]:
    src = fitz.open(stream=pdf_bytes, filetype="pdf")
    total = len(src)

    if mode == "burst":
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
            for idx in range(total):
                single = fitz.open()
                single.insert_pdf(src, from_page=idx, to_page=idx)
                zf.writestr(f"page_{idx + 1}.pdf", single.tobytes(deflate=True))
                single.close()
        src.close()
        return buf.getvalue(), "application/zip", "Split_Pages.zip"

    indices = _parse_page_indices(page_range, total)
    if mode == "remove":
        remove_set = set(indices)
        indices = [i for i in range(total) if i not in remove_set]

    if not indices:
        src.close()
        raise ValueError(f"No valid pages selected (PDF has {total} pages).")

    out = fitz.open()
    for idx in indices:
        out.insert_pdf(src, from_page=idx, to_page=idx)
    data = out.tobytes(garbage=3, deflate=True)
    out.close()
    src.close()
    name = "Removed_Pages.pdf" if mode == "remove" else "Extracted_Pages.pdf"
    return data, "application/pdf", name


def organize_pdf(pdf_bytes: bytes, plan_json: str) -> Tuple[bytes, str, str]:
    """
    plan_json: JSON list of { "page": 1-indexed, "rotate": 0|90|180|270 }
    """
    src = fitz.open(stream=pdf_bytes, filetype="pdf")
    total = len(src)
    plan = json.loads(plan_json) if plan_json else []
    if not plan:
        plan = [{"page": i + 1, "rotate": 0} for i in range(total)]

    out = fitz.open()
    for entry in plan:
        pno = int(entry.get("page", 1)) - 1
        rot = int(entry.get("rotate", 0)) % 360
        if 0 <= pno < total:
            out.insert_pdf(src, from_page=pno, to_page=pno)
            if rot:
                out[-1].set_rotation((out[-1].rotation + rot) % 360)
    data = out.tobytes(garbage=3, deflate=True)
    out.close()
    src.close()
    return data, "application/pdf", "Organized_NearbyPrint.pdf"


def compress_pdf(
    pdf_bytes: bytes,
    level: str = "recommended",
    target_kb: Optional[float] = None,
) -> Tuple[bytes, str, str]:
    doc = fitz.open(stream=pdf_bytes, filetype="pdf")
    if level == "extreme":
        dpi_target, jpg_q = 96, 52
    elif level == "low":
        dpi_target, jpg_q = 180, 84
    else:
        dpi_target, jpg_q = 135, 72

    if target_kb is None or float(target_kb) <= 0:
        if level == "low":
            data = doc.tobytes(garbage=4, deflate=True, clean=True)
            doc.close()
            return data, "application/pdf", "Compressed_NearbyPrint.pdf"

        try:
            doc.rewrite_images(dpi_threshold=dpi_target, dpi_target=dpi_target, quality=jpg_q)
        except Exception:
            pass
        data = doc.tobytes(garbage=4, deflate=True, clean=True)
        doc.close()
        return data, "application/pdf", "Compressed_NearbyPrint.pdf"

    # Target-size adaptive PDF compression (e.g. 5 KB, 50 KB, 100 KB, 200 KB)
    limit = max(2048, int(float(target_kb) * 1024))

    # Try lossless pass first
    try:
        doc.rewrite_images(dpi_threshold=140, dpi_target=140, quality=72)
    except Exception:
        pass
    lossless_data = doc.tobytes(garbage=4, deflate=True, clean=True)
    if len(lossless_data) <= limit:
        doc.close()
        return lossless_data, "application/pdf", "Compressed_Target.pdf"

    # Progressive page raster + JPEG quality ladder to hit tiny portal limits reliably
    ladder = [
        (140, 76, False),
        (115, 62, False),
        (96, 50, False),
        (80, 38, False),
        (68, 28, False),
        (56, 20, False),
        (46, 14, False),
        (38, 11, True),
        (30, 8, True),
        (24, 6, True),
    ]
    best_small = lossless_data
    for dpi, q, gray in ladder:
        cand_doc = fitz.open()
        for page in doc:
            rect = page.rect
            pix = page.get_pixmap(dpi=dpi, colorspace=fitz.csGRAY if gray else fitz.csRGB, alpha=False)
            pil = Image.frombytes("L" if gray else "RGB", (pix.width, pix.height), pix.samples)
            jbuf = io.BytesIO()
            pil.save(jbuf, format="JPEG", quality=q, optimize=True)
            np_page = cand_doc.new_page(width=rect.width, height=rect.height)
            np_page.insert_image(rect, stream=jbuf.getvalue())
        cand_bytes = cand_doc.tobytes(garbage=4, deflate=True, clean=True)
        cand_doc.close()
        if len(cand_bytes) < len(best_small):
            best_small = cand_bytes
        if len(cand_bytes) <= limit:
            doc.close()
            return cand_bytes, "application/pdf", "Compressed_Target.pdf"

    doc.close()
    return best_small, "application/pdf", "Compressed_Target.pdf"


def compress_image_to_target(
    img_bytes: bytes,
    target_kb: Optional[float] = None,
    quality: int = 80,
) -> Tuple[bytes, str, str]:
    """
    Compresses any JPG/PNG/WEBP image cleanly to a requested KB limit (e.g. 5 KB, 20 KB, 50 KB)
    via adaptive JPEG quality binary search + progressive resolution scaling.
    """
    pil = Image.open(io.BytesIO(img_bytes))
    try:
        from PIL import ImageOps

        pil = ImageOps.exif_transpose(pil)
    except Exception:
        pass
    if pil.mode in ("RGBA", "LA", "P"):
        bg = Image.new("RGB", pil.size, (255, 255, 255))
        pil = pil.convert("RGBA")
        bg.paste(pil, mask=pil.split()[-1])
        pil = bg
    else:
        pil = pil.convert("RGB")

    if target_kb is None or float(target_kb) <= 0:
        buf = io.BytesIO()
        pil.save(buf, format="JPEG", quality=max(10, min(95, int(quality))), optimize=True)
        return buf.getvalue(), "image/jpeg", "Compressed_Image.jpg"

    limit = max(1200, int(float(target_kb) * 1024))
    work = pil.copy()

    # Cap absurd 4K dimensions cleanly if targeting small web/portal sizes
    if max(work.size) > 2200:
        work.thumbnail((2200, 2200), Image.Resampling.LANCZOS)

    best_under = None
    best_overall = None

    for _round in range(9):
        # Binary search JPEG quality from 14..94 at current resolution
        lo, hi = 14, 94
        round_smallest = None
        while lo <= hi:
            mid = (lo + hi) // 2
            buf = io.BytesIO()
            work.save(buf, format="JPEG", quality=mid, optimize=True)
            data = buf.getvalue()
            if best_overall is None or len(data) < len(best_overall):
                best_overall = data
            if round_smallest is None or len(data) < len(round_smallest):
                round_smallest = data

            if len(data) <= limit:
                if best_under is None or len(data) > len(best_under):
                    best_under = data
                lo = mid + 1
            else:
                hi = mid - 1

        if best_under is not None:
            return best_under, "image/jpeg", f"Compressed_{int(round(float(target_kb)))}KB.jpg"

        # Still bigger than limit: scale down proportional to sqrt(limit / current_min)
        cur_len = len(round_smallest or best_overall)
        ratio = (limit / max(1, cur_len)) ** 0.5 * 0.90
        ratio = max(0.32, min(0.84, ratio))
        nw = max(48, int(round(work.width * ratio)))
        nh = max(48, int(round(work.height * ratio)))
        if (nw, nh) == work.size:
            break
        work = work.resize((nw, nh), Image.Resampling.LANCZOS)

    out = best_under if best_under is not None else best_overall
    return out, "image/jpeg", f"Compressed_{int(round(float(target_kb)))}KB.jpg"


def repair_pdf(pdf_bytes: bytes) -> Tuple[bytes, str, str]:
    # pikepdf reads broken xrefs/streams leniently and rewrites clean valid PDF
    out_buf = io.BytesIO()
    with pikepdf.Pdf.open(io.BytesIO(pdf_bytes), attempt_recovery=True) as pdf:
        pdf.save(out_buf, linearize=True, compress_streams=True)
    return out_buf.getvalue(), "application/pdf", "Repaired_NearbyPrint.pdf"


def unlock_pdf(pdf_bytes: bytes, password: str = "") -> Tuple[bytes, str, str]:
    out_buf = io.BytesIO()
    with pikepdf.Pdf.open(io.BytesIO(pdf_bytes), password=password) as pdf:
        pdf.save(out_buf)
    return out_buf.getvalue(), "application/pdf", "Unlocked_NearbyPrint.pdf"


def protect_pdf(pdf_bytes: bytes, password: str) -> Tuple[bytes, str, str]:
    if not password:
        raise ValueError("Password is required to protect the PDF.")
    out_buf = io.BytesIO()
    with pikepdf.Pdf.open(io.BytesIO(pdf_bytes)) as pdf:
        enc = pikepdf.Encryption(user=password, owner=password, R=6)
        pdf.save(out_buf, encryption=enc)
    return out_buf.getvalue(), "application/pdf", "Protected_NearbyPrint.pdf"


def rotate_pdf(
    pdf_bytes: bytes, angle: int = 90, page_range: str = "all"
) -> Tuple[bytes, str, str]:
    doc = fitz.open(stream=pdf_bytes, filetype="pdf")
    indices = _parse_page_indices(page_range, len(doc))
    for i in indices:
        doc[i].set_rotation((doc[i].rotation + angle) % 360)
    data = doc.tobytes(garbage=2, deflate=True)
    doc.close()
    return data, "application/pdf", "Rotated_NearbyPrint.pdf"


def add_page_numbers(
    pdf_bytes: bytes, position: str = "bottom-center", prefix: str = "Page "
) -> Tuple[bytes, str, str]:
    doc = fitz.open(stream=pdf_bytes, filetype="pdf")
    total = len(doc)
    for idx, page in enumerate(doc):
        rect = page.rect
        label = f"{prefix}{idx + 1} of {total}"
        if position == "top-right":
            pos = fitz.Point(rect.width - 110, 24)
        elif position == "bottom-right":
            pos = fitz.Point(rect.width - 110, rect.height - 20)
        elif position == "bottom-left":
            pos = fitz.Point(36, rect.height - 20)
        else:
            pos = fitz.Point(rect.width / 2 - 28, rect.height - 20)
        page.insert_text(pos, label, fontsize=10, color=(0.2, 0.25, 0.3))
    data = doc.tobytes(garbage=2, deflate=True)
    doc.close()
    return data, "application/pdf", "Numbered_NearbyPrint.pdf"


def add_watermark(
    pdf_bytes: bytes, text: str = "CONFIDENTIAL", opacity: float = 0.25
) -> Tuple[bytes, str, str]:
    doc = fitz.open(stream=pdf_bytes, filetype="pdf")
    label = (text or "WATERMARK").strip()
    for page in doc:
        rect = page.rect
        box = fitz.Rect(40, rect.height * 0.35, rect.width - 40, rect.height * 0.65)
        try:
            page.insert_textbox(
                box,
                label,
                fontsize=44,
                align=fitz.TEXT_ALIGN_CENTER,
                color=(0.35, 0.35, 0.4),
                fill_opacity=max(0.08, min(0.85, opacity)),
                rotate=0,
            )
        except Exception:
            page.insert_text(
                fitz.Point(rect.width * 0.22, rect.height * 0.5),
                label,
                fontsize=40,
                color=(0.55, 0.55, 0.6),
            )
    data = doc.tobytes(garbage=2, deflate=True)
    doc.close()
    return data, "application/pdf", "Watermarked_NearbyPrint.pdf"


def crop_pdf(
    pdf_bytes: bytes, top_pct: float = 5, right_pct: float = 5, bottom_pct: float = 5, left_pct: float = 5
) -> Tuple[bytes, str, str]:
    doc = fitz.open(stream=pdf_bytes, filetype="pdf")
    for page in doc:
        r = page.rect
        new_box = fitz.Rect(
            r.x0 + r.width * (max(0.0, min(40.0, left_pct)) / 100.0),
            r.y0 + r.height * (max(0.0, min(40.0, top_pct)) / 100.0),
            r.x1 - r.width * (max(0.0, min(40.0, right_pct)) / 100.0),
            r.y1 - r.height * (max(0.0, min(40.0, bottom_pct)) / 100.0),
        )
        if new_box.width > 20 and new_box.height > 20:
            page.set_cropbox(new_box)
    data = doc.tobytes(garbage=2, deflate=True)
    doc.close()
    return data, "application/pdf", "Cropped_NearbyPrint.pdf"


def redact_pdf(pdf_bytes: bytes, terms_text: str) -> Tuple[bytes, str, str]:
    terms = [t.strip() for t in (terms_text or "").split(",") if t.strip()]
    if not terms:
        raise ValueError("Enter at least one word or number to redact permanently.")
    doc = fitz.open(stream=pdf_bytes, filetype="pdf")
    for page in doc:
        found_any = False
        for term in terms:
            for rect in page.search_for(term):
                page.add_redact_annot(rect, fill=(0, 0, 0))
                found_any = True
        if found_any:
            page.apply_redactions()
    data = doc.tobytes(garbage=4, deflate=True)
    doc.close()
    return data, "application/pdf", "Redacted_NearbyPrint.pdf"


def pdf_to_images(pdf_bytes: bytes, fmt: str = "jpg", dpi: int = 200) -> Tuple[bytes, str, str]:
    ext = "png" if fmt.lower() == "png" else "jpg"
    doc = fitz.open(stream=pdf_bytes, filetype="pdf")
    mat = fitz.Matrix(dpi / 72.0, dpi / 72.0)

    if len(doc) == 1:
        pix = doc[0].get_pixmap(matrix=mat, alpha=False)
        img_bytes = pix.tobytes(ext)
        doc.close()
        mime = "image/png" if ext == "png" else "image/jpeg"
        return img_bytes, mime, f"Page_1.{ext}"

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        for i, page in enumerate(doc):
            pix = page.get_pixmap(matrix=mat, alpha=False)
            zf.writestr(f"page_{i + 1}.{ext}", pix.tobytes(ext))
    doc.close()
    return buf.getvalue(), "application/zip", f"PDF_Pages_{ext.upper()}.zip"


def images_to_pdf(
    img_bytes_list: List[bytes], orientation: str = "portrait", scan_clean: bool = False
) -> Tuple[bytes, str, str]:
    doc = fitz.open()
    for raw in img_bytes_list:
        if scan_clean:
            res = warp_and_enhance_card(raw, clean=True)
            import base64

            raw = base64.b64decode(res["imageBase64"])
        pil = Image.open(io.BytesIO(raw)).convert("RGB")
        buf = io.BytesIO()
        pil.save(buf, format="JPEG", quality=92)
        jpg = buf.getvalue()

        w_pt, h_pt = (841.89, 595.28) if orientation == "landscape" else (595.28, 841.89)
        if orientation == "auto" and pil.width > pil.height:
            w_pt, h_pt = 841.89, 595.28
        margin = 24
        scale = min((w_pt - margin * 2) / pil.width, (h_pt - margin * 2) / pil.height)
        dw = pil.width * scale
        dh = pil.height * scale
        x0 = (w_pt - dw) / 2
        y0 = (h_pt - dh) / 2

        page = doc.new_page(width=w_pt, height=h_pt)
        page.insert_image(fitz.Rect(x0, y0, x0 + dw, y0 + dh), stream=jpg)

    data = doc.tobytes(garbage=3, deflate=True)
    doc.close()
    name = "Scanned_Documents_A4.pdf" if scan_clean else "Images_NearbyPrint.pdf"
    return data, "application/pdf", name


def pdf_to_word(pdf_bytes: bytes) -> Tuple[bytes, str, str]:
    from pdf2docx import Converter

    with tempfile.TemporaryDirectory() as tmp:
        in_path = os.path.join(tmp, "input.pdf")
        out_path = os.path.join(tmp, "output.docx")
        with open(in_path, "wb") as f:
            f.write(pdf_bytes)
        cv = Converter(in_path)
        cv.convert(out_path)
        cv.close()
        with open(out_path, "rb") as f:
            data = f.read()
    return (
        data,
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "Converted_NearbyPrint.docx",
    )


def pdf_to_pptx(pdf_bytes: bytes) -> Tuple[bytes, str, str]:
    doc = fitz.open(stream=pdf_bytes, filetype="pdf")
    prs = Presentation()
    prs.slide_width = Inches(13.333)
    prs.slide_height = Inches(7.5)
    blank = prs.slide_layouts[6]
    mat = fitz.Matrix(180 / 72.0, 180 / 72.0)

    for page in doc:
        pix = page.get_pixmap(matrix=mat, alpha=False)
        img_stream = io.BytesIO(pix.tobytes("png"))
        slide = prs.slides.add_slide(blank)
        aspect = pix.width / max(1, pix.height)
        slide_w = 13.333
        slide_h = 7.5
        if aspect > slide_w / slide_h:
            w = slide_w
            h = w / aspect
            left, top = 0, (slide_h - h) / 2
        else:
            h = slide_h
            w = h * aspect
            left, top = (slide_w - w) / 2, 0
        slide.shapes.add_picture(img_stream, Inches(left), Inches(top), width=Inches(w), height=Inches(h))

    doc.close()
    out = io.BytesIO()
    prs.save(out)
    return (
        out.getvalue(),
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        "Converted_Slides.pptx",
    )


def pdf_to_excel(pdf_bytes: bytes) -> Tuple[bytes, str, str]:
    doc = fitz.open(stream=pdf_bytes, filetype="pdf")
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Page 1"

    for idx, page in enumerate(doc):
        sheet = ws if idx == 0 else wb.create_sheet(title=f"Page {idx + 1}")
        tables = []
        try:
            tf = page.find_tables()
            tables = tf.tables if tf else []
        except Exception:
            tables = []

        if tables:
            for tbl in tables:
                for row in tbl.extract():
                    sheet.append([cell if cell is not None else "" for cell in row])
                sheet.append([])
        else:
            lines = page.get_text("text").splitlines()
            for line in lines:
                cols = [c.strip() for c in line.split("  ") if c.strip()]
                sheet.append(cols if cols else [line])

    doc.close()
    out = io.BytesIO()
    wb.save(out)
    return (
        out.getvalue(),
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Extracted_Tables.xlsx",
    )


def word_to_pdf(docx_bytes: bytes) -> Tuple[bytes, str, str]:
    docx = DocxDocument(io.BytesIO(docx_bytes))
    buf = io.BytesIO()
    pdf = SimpleDocTemplate(buf, pagesize=A4, leftMargin=44, rightMargin=44, topMargin=44, bottomMargin=44)
    styles = getSampleStyleSheet()
    story = []

    for para in docx.paragraphs:
        txt = para.text.strip()
        if not txt:
            story.append(Spacer(1, 8))
            continue
        style_name = para.style.name.lower() if para.style else ""
        st = styles["Heading2"] if "heading" in style_name else styles["Normal"]
        story.append(Paragraph(txt.replace("&", "&amp;").replace("<", "&lt;"), st))
        story.append(Spacer(1, 6))

    for tbl in docx.tables:
        rows = [[c.text.strip() for c in r.cells] for r in tbl.rows]
        if rows:
            t = Table(rows)
            t.setStyle(
                TableStyle(
                    [
                        ("GRID", (0, 0), (-1, -1), 0.5, colors.grey),
                        ("BACKGROUND", (0, 0), (-1, 0), colors.whitesmoke),
                        ("FONTSIZE", (0, 0), (-1, -1), 9),
                    ]
                )
            )
            story.append(Spacer(1, 8))
            story.append(t)
            story.append(Spacer(1, 10))

    if not story:
        story.append(Paragraph("Empty document", styles["Normal"]))
    pdf.build(story)
    return buf.getvalue(), "application/pdf", "Word_Converted.pdf"


def excel_to_pdf(xlsx_bytes: bytes) -> Tuple[bytes, str, str]:
    wb = openpyxl.load_workbook(io.BytesIO(xlsx_bytes), data_only=True)
    buf = io.BytesIO()
    pdf = SimpleDocTemplate(buf, pagesize=A4, leftMargin=32, rightMargin=32, topMargin=36, bottomMargin=36)
    styles = getSampleStyleSheet()
    story = []

    for ws in wb.worksheets:
        story.append(Paragraph(f"Sheet: {ws.title}", styles["Heading2"]))
        story.append(Spacer(1, 6))
        rows = [["" if v is None else str(v)[:48] for v in r] for r in ws.iter_rows(values_only=True)]
        rows = [r for r in rows if any(cell != "" for cell in r)]
        if rows:
            t = Table(rows[:150], repeatRows=1)
            t.setStyle(
                TableStyle(
                    [
                        ("GRID", (0, 0), (-1, -1), 0.4, colors.lightgrey),
                        ("BACKGROUND", (0, 0), (-1, 0), colors.Color(0.92, 0.96, 0.93)),
                        ("FONTSIZE", (0, 0), (-1, -1), 8),
                    ]
                )
            )
            story.append(t)
        story.append(Spacer(1, 14))

    if not story:
        story.append(Paragraph("Empty workbook", styles["Normal"]))
    pdf.build(story)
    return buf.getvalue(), "application/pdf", "Excel_Converted.pdf"


def pptx_to_pdf(pptx_bytes: bytes) -> Tuple[bytes, str, str]:
    prs = Presentation(io.BytesIO(pptx_bytes))
    buf = io.BytesIO()
    pdf = SimpleDocTemplate(buf, pagesize=A4, leftMargin=44, rightMargin=44, topMargin=44, bottomMargin=44)
    styles = getSampleStyleSheet()
    story = []

    for idx, slide in enumerate(prs.slides, start=1):
        story.append(Paragraph(f"Slide {idx}", styles["Heading2"]))
        story.append(Spacer(1, 6))
        for shape in slide.shapes:
            if hasattr(shape, "text") and shape.text.strip():
                for line in shape.text.splitlines():
                    if line.strip():
                        story.append(Paragraph(line.strip().replace("&", "&amp;"), styles["Normal"]))
                        story.append(Spacer(1, 4))
        story.append(Spacer(1, 14))

    if not story:
        story.append(Paragraph("Empty presentation", styles["Normal"]))
    pdf.build(story)
    return buf.getvalue(), "application/pdf", "Slides_Converted.pdf"


def html_to_pdf(html_content: str) -> Tuple[bytes, str, str]:
    html_text = html_content.strip() or "<p>Empty HTML content</p>"
    if "<html" not in html_text.lower():
        html_text = f"<html><body style='font-family:sans-serif;font-size:11pt;'>{html_text}</body></html>"
    buf = io.BytesIO()
    story = fitz.Story(html=html_text)
    mediabox = fitz.paper_rect("a4")
    where = mediabox + (36, 36, -36, -36)
    writer = fitz.DocumentWriter(buf)
    more = 1
    while more:
        dev = writer.begin_page(mediabox)
        more, _ = story.place(where)
        story.draw(dev, None)
        writer.end_page()
    writer.close()
    return buf.getvalue(), "application/pdf", "HTML_Converted.pdf"


def pdf_to_markdown(pdf_bytes: bytes) -> Tuple[bytes, str, str]:
    doc = fitz.open(stream=pdf_bytes, filetype="pdf")
    try:
        import pymupdf4llm

        md = pymupdf4llm.to_markdown(doc)
    except Exception:
        parts = []
        for idx, page in enumerate(doc, start=1):
            parts.append(f"## Page {idx}\n\n{page.get_text('text').strip()}")
        md = "\n\n---\n\n".join(parts)
    doc.close()
    return md.encode("utf-8"), "text/markdown; charset=utf-8", "Extracted_Text.md"


def ocr_searchable_pdf(pdf_bytes: bytes) -> Tuple[bytes, str, str]:
    """
    Rebuilds a clean text-searchable PDF overlay using Tesseract if available on system,
    otherwise extracts embedded text layer + renders crisp clean A4 copy.
    """
    doc = fitz.open(stream=pdf_bytes, filetype="pdf")
    has_text = any(bool(p.get_text("text").strip()) for p in doc)
    if has_text:
        data = doc.tobytes(garbage=3, deflate=True, clean=True)
        doc.close()
        return data, "application/pdf", "Searchable_OCR.pdf"

    # Attempt PyMuPDF built-in Tesseract OCR per page if tesseract is present on PATH
    out = fitz.open()
    for page in doc:
        try:
            tp = page.get_textpage_ocr(flags=3, full=True)
            txt = page.get_text("text", textpage=tp)
            pix = page.get_pixmap(dpi=150, alpha=False)
            np_page = out.new_page(width=page.rect.width, height=page.rect.height)
            np_page.insert_image(np_page.rect, stream=pix.tobytes("jpg"))
            if txt.strip():
                np_page.insert_text(fitz.Point(20, 20), txt[:4000], fontsize=8, render_mode=3)
        except Exception:
            out.insert_pdf(doc, from_page=page.number, to_page=page.number)
    data = out.tobytes(garbage=3, deflate=True)
    out.close()
    doc.close()
    return data, "application/pdf", "OCR_Processed.pdf"


def pdf_to_pdfa(pdf_bytes: bytes) -> Tuple[bytes, str, str]:
    out_buf = io.BytesIO()
    with pikepdf.Pdf.open(io.BytesIO(pdf_bytes)) as pdf:
        with pdf.open_metadata() as meta:
            meta["dc:title"] = meta.get("dc:title") or "NearbyPrint Archival PDF"
            meta["pdfaid:part"] = "1"
            meta["pdfaid:conformance"] = "B"
        pdf.save(out_buf, linearize=True, compress_streams=True)
    return out_buf.getvalue(), "application/pdf", "Archival_PDFA.pdf"


def compare_pdfs(pdf_a: bytes, pdf_b: bytes) -> Tuple[bytes, str, str]:
    da = fitz.open(stream=pdf_a, filetype="pdf")
    db = fitz.open(stream=pdf_b, filetype="pdf")
    lines_a = "\n".join(p.get_text("text") for p in da).splitlines()
    lines_b = "\n".join(p.get_text("text") for p in db).splitlines()
    da.close()
    db.close()

    diff = list(difflib.unified_diff(lines_a, lines_b, fromfile="Original.pdf", tofile="Updated.pdf", lineterm=""))
    buf = io.BytesIO()
    pdf = SimpleDocTemplate(buf, pagesize=A4, leftMargin=36, rightMargin=36, topMargin=36, bottomMargin=36)
    styles = getSampleStyleSheet()
    story = [Paragraph("PDF Comparison Report", styles["Heading1"]), Spacer(1, 10)]
    if not diff:
        story.append(Paragraph("Both PDF documents contain identical extracted text.", styles["Normal"]))
    else:
        for line in diff[:400]:
            color = "#15803d" if line.startswith("+") else "#b91c1c" if line.startswith("-") else "#334155"
            safe = line.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
            story.append(Paragraph(f"<font color='{color}'>{safe}</font>", styles["Code"]))
    pdf.build(story)
    return buf.getvalue(), "application/pdf", "Comparison_Report.pdf"


def _signature_to_transparent_png(sig_bytes: bytes) -> bytes:
    """Turns handwritten signature photo/canvas into crisp transparent ink PNG."""
    pil = Image.open(io.BytesIO(sig_bytes)).convert("RGBA")
    arr = np.array(pil)
    rgb = arr[:, :, :3].astype(np.float32)
    lum = 0.299 * rgb[:, :, 0] + 0.587 * rgb[:, :, 1] + 0.114 * rgb[:, :, 2]
    # Keep dark pen strokes, drop white/light paper background cleanly
    alpha = arr[:, :, 3].copy()
    is_bg = lum > 205
    alpha[is_bg] = 0
    arr[:, :, 3] = alpha
    out = io.BytesIO()
    Image.fromarray(arr).save(out, format="PNG")
    return out.getvalue()


def sign_and_self_attest(
    file_bytes_list: List[Tuple[str, bytes]],
    signature_bytes: Optional[bytes] = None,
    signer_name: str = "",
    attest_label: str = "SELF ATTESTED",
    include_date: bool = True,
    position: str = "bottom-right",
    auto_crop_cards: bool = False,
) -> Tuple[bytes, str, str]:
    """
    Combines uploaded images and/or PDFs into one crisp A4 PDF and stamps the user's
    signature + Self-Attested declaration + date cleanly onto every page.
    """
    out = fitz.open()
    for fname, raw in file_bytes_list:
        is_pdf = fname.lower().endswith(".pdf") or raw[:4] == b"%PDF"
        if is_pdf:
            src = fitz.open(stream=raw, filetype="pdf")
            out.insert_pdf(src)
            src.close()
        else:
            if auto_crop_cards:
                res = warp_and_enhance_card(raw, clean=True)
                import base64

                raw = base64.b64decode(res["imageBase64"])
            pil = Image.open(io.BytesIO(raw)).convert("RGB")
            buf = io.BytesIO()
            pil.save(buf, format="JPEG", quality=92)
            jpg = buf.getvalue()
            w_pt, h_pt = 595.28, 841.89
            margin = 28
            scale = min((w_pt - margin * 2) / pil.width, (h_pt - margin * 2) / pil.height)
            dw, dh = pil.width * scale, pil.height * scale
            x0, y0 = (w_pt - dw) / 2, (h_pt - dh) / 2
            page = out.new_page(width=w_pt, height=h_pt)
            page.insert_image(fitz.Rect(x0, y0, x0 + dw, y0 + dh), stream=jpg)

    if len(out) == 0:
        raise ValueError("Upload at least one image or PDF to self-attest.")

    sig_png = _signature_to_transparent_png(signature_bytes) if signature_bytes else None
    date_str = datetime.now().strftime("%d-%m-%Y") if include_date else ""
    label = (attest_label or "SELF ATTESTED").strip()

    for page in out:
        r = page.rect
        box_w = 172
        box_h = 74
        if position == "bottom-left":
            bx = 28
            by = r.height - box_h - 22
        elif position == "bottom-center":
            bx = (r.width - box_w) / 2
            by = r.height - box_h - 22
        else:
            bx = r.width - box_w - 28
            by = r.height - box_h - 22

        # Soft white backdrop so stamp remains legible even over border artwork
        stamp_rect = fitz.Rect(bx, by, bx + box_w, by + box_h)
        page.draw_rect(
            stamp_rect,
            color=(0.12, 0.25, 0.55),
            fill=(1, 1, 1),
            width=1.0,
            fill_opacity=0.88,
        )
        if label:
            page.insert_text(
                fitz.Point(bx + 8, by + 13),
                label.upper()[:28],
                fontsize=8.5,
                color=(0.1, 0.22, 0.52),
            )
        if sig_png:
            page.insert_image(
                fitz.Rect(bx + 10, by + 16, bx + box_w - 10, by + box_h - 22),
                stream=sig_png,
                keep_proportion=True,
            )
        footer_parts = [p for p in [signer_name.strip(), date_str] if p]
        if footer_parts:
            page.insert_text(
                fitz.Point(bx + 8, by + box_h - 8),
                " · ".join(footer_parts)[:34],
                fontsize=7.5,
                color=(0.15, 0.2, 0.28),
            )

    data = out.tobytes(garbage=3, deflate=True)
    out.close()
    return data, "application/pdf", "Self_Attested_Document.pdf"


_PAPER_POINTS = {
    "A4": (595.28, 841.89),
    "A3": (841.89, 1190.55),
    "LETTER": (612.0, 792.0),
    "LEGAL": (612.0, 1008.0),
}


def prepare_print_ready_file(
    raw_bytes: bytes,
    file_name: str = "document",
    mime_type: str = "",
    color_mode: str = "bw",
    page_range: str = "all",
    paper_size: str = "A4",
    orientation: str = "portrait",
    copies: int = 1,
) -> Tuple[bytes, str, str]:
    """
    Applies customer print settings (B&W grayscale conversion, selected page range,
    paper size & orientation) so manual shop downloads match the paid order.
    """
    from PIL import ImageOps

    lower_name = (file_name or "document").lower()
    lower_mime = (mime_type or "").lower()
    is_bw = str(color_mode or "bw").lower() == "bw"
    ori = "landscape" if str(orientation).lower() == "landscape" else "portrait"
    base_dims = _PAPER_POINTS.get(str(paper_size or "A4").upper(), _PAPER_POINTS["A4"])
    target_w, target_h = (
        (max(base_dims), min(base_dims))
        if ori == "landscape"
        else (min(base_dims), max(base_dims))
    )

    stem = os.path.splitext(os.path.basename(file_name or "document"))[0][:80] or "document"
    tags = ["BW" if is_bw else "Color"]
    if page_range and page_range.strip().lower() != "all":
        clean_range = page_range.strip().replace(" ", "").replace(",", "_")[:24]
        tags.append(f"p{clean_range}")
    if int(copies or 1) > 1:
        tags.append(f"{int(copies)}copies")
    tag_suffix = "_".join(tags)

    is_pdf = lower_mime == "application/pdf" or lower_name.endswith(".pdf")
    is_docx = lower_name.endswith(".docx") or "wordprocessingml" in lower_mime
    is_image = lower_mime.startswith("image/") or lower_name.endswith(
        (".jpg", ".jpeg", ".png", ".webp", ".bmp")
    )

    if is_image and not is_pdf:
        pil = Image.open(io.BytesIO(raw_bytes))
        try:
            pil = ImageOps.exif_transpose(pil)
        except Exception:
            pass
        if pil.mode in ("RGBA", "LA", "P"):
            bg = Image.new("RGB", pil.size, (255, 255, 255))
            rgba = pil.convert("RGBA")
            bg.paste(rgba, mask=rgba.split()[-1])
            pil = bg
        elif pil.mode not in ("RGB", "L"):
            pil = pil.convert("RGB")

        if is_bw:
            pil = ImageOps.grayscale(pil)

        keep_png = lower_name.endswith(".png") or lower_mime == "image/png"
        out_buf = io.BytesIO()
        if keep_png:
            pil.save(out_buf, format="PNG", optimize=True)
            return out_buf.getvalue(), "image/png", f"{stem}_{tag_suffix}.png"
        if pil.mode not in ("RGB", "L"):
            pil = pil.convert("RGB")
        pil.save(out_buf, format="JPEG", quality=92, optimize=True)
        return out_buf.getvalue(), "image/jpeg", f"{stem}_{tag_suffix}.jpg"

    pdf_source = raw_bytes
    if is_docx:
        pdf_source, _, _ = word_to_pdf(raw_bytes)
        is_pdf = True

    if not is_pdf:
        return raw_bytes, (mime_type or "application/octet-stream"), file_name

    src = fitz.open(stream=pdf_source, filetype="pdf")
    total_pages = len(src)
    if total_pages == 0:
        src.close()
        return raw_bytes, "application/pdf", f"{stem}_{tag_suffix}.pdf"

    indices = _parse_page_indices(page_range or "all", total_pages)
    if not indices:
        indices = list(range(total_pages))

    out = fitz.open()
    dpi = 180 if len(indices) > 12 else 210

    for idx in indices:
        src_page = src[idx]
        src_rect = src_page.rect
        if src_rect.width <= 0 or src_rect.height <= 0:
            continue

        scale = min(target_w / src_rect.width, target_h / src_rect.height)
        dw = src_rect.width * scale
        dh = src_rect.height * scale
        x0 = (target_w - dw) / 2.0
        y0 = (target_h - dh) / 2.0
        dest_rect = fitz.Rect(x0, y0, x0 + dw, y0 + dh)

        out_page = out.new_page(width=target_w, height=target_h)
        if is_bw:
            pix = src_page.get_pixmap(dpi=dpi, colorspace=fitz.csGRAY, alpha=False)
            pil_gray = Image.frombytes("L", (pix.width, pix.height), pix.samples)
            jbuf = io.BytesIO()
            pil_gray.save(jbuf, format="JPEG", quality=90, optimize=True)
            out_page.insert_image(dest_rect, stream=jbuf.getvalue(), keep_proportion=True)
        else:
            out_page.show_pdf_page(dest_rect, src, idx, keep_proportion=True)

    data = out.tobytes(garbage=3, deflate=True)
    out.close()
    src.close()
    return data, "application/pdf", f"{stem}_{tag_suffix}.pdf"
