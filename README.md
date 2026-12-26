# QR Se Print — Smart QR Print & ID Card Hub (MERN)

**Developed by [EasyUVerse Shop](https://easyuverse.shop)**

A full-stack MERN application where customers scan a shop's unique QR code, upload PDFs or ID cards (Aadhaar, PAN, Voter ID), let AI auto-crop ID cards to exact CR80 size (`85.6mm × 53.98mm`) on an A4 sheet with live preview, and send print commands to the Admin Dashboard.

---

## Features Overview

- **Customer Flow**: QR code landing (`/s/:shopCode`), Shop Open/Close status, PDF/Document print, Aadhaar/ID Card AI Auto-Crop to A4, Passport Photo Grid (8 photos), Brightness/Contrast/Rotate/Flip controls, Cut Marks, Live A4 Preview, Cash at Counter (default) + Online Payment Info page, Live Token Queue Tracking (`/track/:token`), Digital Receipt, 5-Star Feedback, Dark/Light mode, English/हिंदी toggle.
- **Admin Panel (`/admin`)**: Real-time Socket.io queue with sound alerts, Approve & Print, Reject, Mark Paid & Complete, CSV Export, Today's Printouts & Income, 7-Day Analytics, B&W (`₹10` default) & Color pricing customization, Bulk Page Discounts, Coupons, Frontend/Proprietor/Address/Social customization, Printable Shop QR Code, Payment Gateway & Google AdSense settings, Privacy Auto-Wipe.
- **Persistent Cloud Storage**: Cloudinary integration (`backend/utils/cloudinaryStorage.js`) with automatic local fallback for localhost.
- **Keep-Alive Health API**: `/api/health`, `/health`, and `/ping` endpoints for 15-minute uptime monitoring on Render.
- **AdSense-Ready Legal Pages**: `/about`, `/privacy-policy`, `/terms`, `/refund-policy`, `/help`, `/contact`.

---

## 1. Localhost Setup (Run & Test Locally)

### Prerequisites
- **Node.js** v18+ (tested on v26)
- **MongoDB** running locally (`mongodb://127.0.0.1:27017/qrseprint`) OR a **MongoDB Atlas** connection string

### Step 1: Edit `.env` Files
1. Open `backend/.env` and update `MONGO_URI` (and optionally `CLOUDINARY_*` keys):
   ```env
   PORT=5000
   MONGO_URI=mongodb://127.0.0.1:27017/qrseprint
   JWT_SECRET=qrseprint_local_jwt_secret_change_in_prod
   CORS_ORIGINS=http://localhost:5173
   FRONTEND_URL=http://localhost:5173
   SHOP_CODE=QRPRINT01
   ADMIN_USERNAME=admin
   ADMIN_PASSWORD=admin123
   PRINT_BRIDGE_KEY=qrprint_bridge_key

   # Optional on localhost, recommended on Render:
   CLOUDINARY_CLOUD_NAME=your_cloud_name
   CLOUDINARY_API_KEY=your_api_key
   CLOUDINARY_API_SECRET=your_api_secret
   ```
2. Open `frontend/.env`:
   ```env
   VITE_API_URL=http://localhost:5000
   ```

### Step 1.5: Start Python AI Document Cropping Microservice (YOLOv8-Seg + OpenCV + Tesseract)
> **Optional but Recommended:** When running, uploaded Aadhaar/PAN/Custom cards are automatically segmented via **YOLOv8-Seg**, perspective-warped with **OpenCV**, auto-rotated via **Tesseract OSD**, and glare-reduced via **LAB CLAHE**. (If offline, the app seamlessly falls back to the built-in browser CV engine.)

1. Install **Tesseract OCR** on your OS (for `pytesseract.image_to_osd` auto-rotation).
2. *(Optional)* Place your custom trained YOLOv8 segmentation weights at:
   `ai-document-service/models/document_seg.pt`
   *(If not placed yet, it falls back cleanly to `yolov8n-seg.pt` + OpenCV contour extraction.)*
3. Create a virtual environment & run FastAPI on port `8000`:
```bash
cd ai-document-service
python -m venv venv
# Windows PowerShell:
.\venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn main:app --host 0.0.0.0 --port 8000 --reload
```
Health check: `http://localhost:8000/health` | Standalone side-by-side uploader UI: `http://localhost:5173/ai-crop`

### Step 2: Start Backend
```bash
cd backend
npm install
npm run dev
```
Backend will run on `http://localhost:5000`.
Test health endpoint: `http://localhost:5000/api/health`

### Step 3: Start Frontend
```bash
cd frontend
npm install
npm run dev
```
Frontend will run on `http://localhost:5173`.
- Customer Page: `http://localhost:5173`
- Admin Panel: `http://localhost:5173/admin` (Default login: `admin` / `admin123`)

---

## 2. Keeping Render Server Awake (15-Min Health Ping)

Render's free tier sleeps after 15 minutes of inactivity. Use **UptimeRobot** or **Cron-job.org** (free) to send a `GET` request every **10–14 minutes** to:
```
https://your-render-backend.onrender.com/api/health
```
(Aliases `/health` and `/ping` also work and return `200 OK` with `{ ok: true, status: "alive", dbConnected: true }`).

---

## 3. Deploying to Render (Backend) & Vercel (Frontend)

### Backend on Render
1. Push this repo to GitHub.
2. Create a **New Web Service** on Render pointing to `backend/` (or use `render.yaml`).
3. Set Environment Variables: `MONGO_URI`, `JWT_SECRET`, `CORS_ORIGINS` (your Vercel URL), `FRONTEND_URL` (your Vercel URL), `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`.

### Frontend on Vercel
1. Import the repo in Vercel and set **Root Directory** to `frontend`.
2. Add Environment Variable: `VITE_API_URL=https://your-render-backend.onrender.com`.
3. Deploy! (`frontend/vercel.json` handles SPA routing automatically).

---

## 4. Optional: Local Print Bridge (Silent Printing on Shop PC)

To print directly to a physical USB/Wi-Fi printer from the Render cloud without browser dialogs:
```bash
cd print-agent
npm install
set BACKEND_URL=https://your-render-backend.onrender.com
set PRINT_BRIDGE_KEY=qrprint_bridge_key
npm start
```
