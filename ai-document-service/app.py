"""
Hugging Face Spaces (Gradio SDK - 100% Free, No Docker Required) entry point.
Mounts a Gradio demo UI at "/" while keeping FastAPI endpoints
("/api/crop-document" and "/health") active for the Node.js backend.
"""
import base64
import io
import gradio as gr
from PIL import Image

from main import app
from document_cropper import process_document_bytes


def gradio_crop(pil_img, enhance):
    if pil_img is None:
        return None
    buf = io.BytesIO()
    pil_img.save(buf, format="JPEG", quality=95)
    result = process_document_bytes(buf.getvalue(), enhance=enhance)
    out_bytes = base64.b64decode(result["image_base64"])
    return Image.open(io.BytesIO(out_bytes))


demo = gr.Interface(
    fn=gradio_crop,
    inputs=[
        gr.Image(type="pil", label="Upload ID Card / Document"),
        gr.Checkbox(value=True, label="Reduce Glare (CLAHE)"),
    ],
    outputs=gr.Image(type="pil", label="AI Cropped & Aligned"),
    title="QR Se Print — AI Document Cropper",
    description="YOLOv8-Seg + OpenCV Perspective Warp + Tesseract Auto-Rotation. API endpoint: POST /api/crop-document",
)

# Mount Gradio onto FastAPI so both Gradio UI and /api/crop-document work on port 7860
app = gr.mount_gradio_app(app, demo, path="/")

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=7860)
