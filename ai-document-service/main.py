import logging
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware

from document_cropper import process_document_bytes

logging.basicConfig(level=logging.INFO)

app = FastAPI(
    title="QR Se Print — AI Document Cropping Microservice",
    version="1.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/")
def root():
    return {
        "ok": True,
        "service": "qrseprint-ai-document-service",
        "endpoints": ["/health", "/api/crop-document", "/docs"],
    }


@app.get("/health")
def health():
    return {"ok": True, "service": "ai-document-service"}


@app.post("/api/crop-document")
async def crop_document(
    file: UploadFile = File(...),
    enhance: bool = Form(True),
    side: str = Form("front"),
    card_preset: str = Form("aadhaar"),
):
    content = await file.read()
    if not content:
        raise HTTPException(status_code=400, detail="Empty file uploaded")

    try:
        result = process_document_bytes(content, enhance=enhance, side=side, card_preset=card_preset)
        return {
            "ok": True,
            "filename": file.filename,
            **result,
        }
    except ValueError as err:
        raise HTTPException(status_code=400, detail=str(err))
    except Exception as err:
        raise HTTPException(status_code=500, detail=f"AI crop failed: {err}")
