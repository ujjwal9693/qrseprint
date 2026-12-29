import json
import os
from typing import List, Optional

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import JSONResponse, Response
import uvicorn

import pdf_ops
from vision import remove_bg_portrait, warp_and_enhance_card

app = FastAPI(title="NearbyPrint Python Vision & PDF Engine", version="1.0.0")


@app.get("/health")
def health():
    return {"ok": True, "service": "nearbyprint-python-backend"}


@app.post("/vision/card-crop")
async def vision_card_crop(
    file: UploadFile = File(...),
    corners: Optional[str] = Form(None),
    clean: str = Form("true"),
):
    try:
        raw = await file.read()
        parsed_corners = json.loads(corners) if corners else None
        clean_flag = clean.lower() != "false"
        result = warp_and_enhance_card(raw, corners=parsed_corners, clean=clean_flag)
        return JSONResponse(result)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/vision/remove-bg")
async def vision_remove_bg(
    file: UploadFile = File(...),
    bgHex: str = Form("#ffffff"),
    alphaMatting: str = Form("true"),
):
    try:
        raw = await file.read()
        res = remove_bg_portrait(
            raw, bg_hex=bgHex, alpha_matting=(alphaMatting.lower() != "false")
        )
        return JSONResponse(res)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/pdf/run")
async def pdf_run(
    tool: str = Form(...),
    files: List[UploadFile] = File(default=[]),
    signature: Optional[UploadFile] = File(None),
    options: str = Form("{}"),
):
    try:
        opts = json.loads(options) if options else {}
        named_files = []
        for f in files:
            named_files.append((f.filename or "file", await f.read()))
        raw_list = [b for _, b in named_files]

        if tool == "merge":
            data, mime, fname = pdf_ops.merge_pdfs(raw_list)
        elif tool in ("split", "extract", "remove_pages", "burst"):
            mode = (
                "burst"
                if opts.get("burst")
                else "remove"
                if tool == "remove_pages"
                else "extract"
            )
            data, mime, fname = pdf_ops.split_or_extract_pdf(
                raw_list[0], mode=mode, page_range=opts.get("pageRange", "1-1")
            )
        elif tool == "organize":
            data, mime, fname = pdf_ops.organize_pdf(
                raw_list[0], json.dumps(opts.get("plan", []))
            )
        elif tool == "compress":
            tkb = opts.get("targetKb")
            data, mime, fname = pdf_ops.compress_pdf(
                raw_list[0],
                level=opts.get("level", "recommended"),
                target_kb=float(tkb) if tkb else None,
            )
        elif tool == "compress_image":
            tkb = opts.get("targetKb")
            data, mime, fname = pdf_ops.compress_image_to_target(
                raw_list[0],
                target_kb=float(tkb) if tkb else None,
                quality=int(opts.get("quality", 80)),
            )
        elif tool == "repair":
            data, mime, fname = pdf_ops.repair_pdf(raw_list[0])
        elif tool == "unlock":
            data, mime, fname = pdf_ops.unlock_pdf(
                raw_list[0], password=opts.get("password", "")
            )
        elif tool == "protect":
            data, mime, fname = pdf_ops.protect_pdf(
                raw_list[0], password=opts.get("password", "")
            )
        elif tool == "rotate":
            data, mime, fname = pdf_ops.rotate_pdf(
                raw_list[0],
                angle=int(opts.get("angle", 90)),
                page_range=opts.get("pageRange", "all"),
            )
        elif tool == "page_numbers":
            data, mime, fname = pdf_ops.add_page_numbers(
                raw_list[0],
                position=opts.get("position", "bottom-center"),
                prefix=opts.get("prefix", "Page "),
            )
        elif tool == "watermark":
            data, mime, fname = pdf_ops.add_watermark(
                raw_list[0],
                text=opts.get("text", "CONFIDENTIAL"),
                opacity=float(opts.get("opacity", 0.25)),
            )
        elif tool == "crop_pdf":
            data, mime, fname = pdf_ops.crop_pdf(
                raw_list[0],
                top_pct=float(opts.get("topPct", 5)),
                right_pct=float(opts.get("rightPct", 5)),
                bottom_pct=float(opts.get("bottomPct", 5)),
                left_pct=float(opts.get("leftPct", 5)),
            )
        elif tool == "redact":
            data, mime, fname = pdf_ops.redact_pdf(
                raw_list[0], terms_text=opts.get("terms", "")
            )
        elif tool == "pdf_to_jpg":
            data, mime, fname = pdf_ops.pdf_to_images(
                raw_list[0], fmt=opts.get("format", "jpg"), dpi=int(opts.get("dpi", 200))
            )
        elif tool == "img_to_pdf":
            data, mime, fname = pdf_ops.images_to_pdf(
                raw_list, orientation=opts.get("orientation", "portrait"), scan_clean=False
            )
        elif tool == "scan_to_pdf":
            data, mime, fname = pdf_ops.images_to_pdf(
                raw_list, orientation="portrait", scan_clean=True
            )
        elif tool == "pdf_to_word":
            data, mime, fname = pdf_ops.pdf_to_word(raw_list[0])
        elif tool == "pdf_to_pptx":
            data, mime, fname = pdf_ops.pdf_to_pptx(raw_list[0])
        elif tool == "pdf_to_excel":
            data, mime, fname = pdf_ops.pdf_to_excel(raw_list[0])
        elif tool == "word_to_pdf":
            data, mime, fname = pdf_ops.word_to_pdf(raw_list[0])
        elif tool == "excel_to_pdf":
            data, mime, fname = pdf_ops.excel_to_pdf(raw_list[0])
        elif tool == "pptx_to_pdf":
            data, mime, fname = pdf_ops.pptx_to_pdf(raw_list[0])
        elif tool == "html_to_pdf":
            data, mime, fname = pdf_ops.html_to_pdf(opts.get("html", ""))
        elif tool == "pdf_to_markdown":
            data, mime, fname = pdf_ops.pdf_to_markdown(raw_list[0])
        elif tool == "ocr":
            data, mime, fname = pdf_ops.ocr_searchable_pdf(raw_list[0])
        elif tool == "pdf_to_pdfa":
            data, mime, fname = pdf_ops.pdf_to_pdfa(raw_list[0])
        elif tool == "compare":
            if len(raw_list) < 2:
                raise ValueError("Upload 2 PDF files to compare.")
            data, mime, fname = pdf_ops.compare_pdfs(raw_list[0], raw_list[1])
        elif tool in ("sign_pdf", "self_attest"):
            sig_bytes = await signature.read() if signature else None
            data, mime, fname = pdf_ops.sign_and_self_attest(
                named_files,
                signature_bytes=sig_bytes,
                signer_name=opts.get("signerName", ""),
                attest_label=opts.get(
                    "attestLabel", "SELF ATTESTED" if tool == "self_attest" else ""
                ),
                include_date=bool(opts.get("includeDate", True)),
                position=opts.get("position", "bottom-right"),
                auto_crop_cards=bool(opts.get("autoCropCards", False)),
            )
        elif tool == "print_ready":
            src_name, src_bytes = named_files[0]
            data, mime, fname = pdf_ops.prepare_print_ready_file(
                src_bytes,
                file_name=opts.get("fileName", src_name),
                mime_type=opts.get("mimeType", ""),
                color_mode=opts.get("colorMode", "bw"),
                page_range=opts.get("pageRange", "all"),
                paper_size=opts.get("paperSize", "A4"),
                orientation=opts.get("orientation", "portrait"),
                copies=int(opts.get("copies", 1)),
            )
        else:
            raise ValueError(f"Unsupported PDF tool: {tool}")

        orig_bytes = sum(len(b) for b in raw_list)
        return Response(
            content=data,
            media_type=mime,
            headers={
                "Content-Disposition": f'attachment; filename="{fname}"',
                "X-Output-Filename": fname,
                "X-Original-Size": str(orig_bytes),
                "X-Compressed-Size": str(len(data)),
            },
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


if __name__ == "__main__":
    host = os.environ.get("PY_BACKEND_HOST", "0.0.0.0")
    port = int(os.environ.get("PORT") or os.environ.get("PY_BACKEND_PORT") or "8010")
    uvicorn.run(app, host=host, port=port, log_level="warning")
