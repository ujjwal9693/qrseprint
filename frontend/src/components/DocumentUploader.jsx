import React, { useState } from 'react';
import { Upload, Sparkles, Download, CheckCircle2, Loader2, AlertCircle } from 'lucide-react';
import { api, resolveFileUrl } from '../utils/api';

export default function DocumentUploader({ onConfirm }) {
  const [originalUrl, setOriginalUrl] = useState('');
  const [croppedUrl, setCroppedUrl] = useState('');
  const [meta, setMeta] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [enhance, setEnhance] = useState(true);
  const [dragging, setDragging] = useState(false);

  const processFile = async (file) => {
    if (!file) return;
    if (!['image/jpeg', 'image/jpg', 'image/png', 'image/webp'].includes(file.type)) {
      setError('Please upload a JPG, PNG, or WEBP image.');
      return;
    }

    setError('');
    setOriginalUrl(URL.createObjectURL(file));
    setCroppedUrl('');
    setMeta(null);
    setLoading(true);

    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('enhance', String(enhance));

      const { data } = await api.post('/documents/crop', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });

      if (data?.ok && (data.imageBase64 || data.croppedUrl)) {
        const finalUrl = data.imageBase64
          ? `data:image/jpeg;base64,${data.imageBase64}`
          : resolveFileUrl(data.croppedUrl);
        setCroppedUrl(finalUrl);
        setMeta({
          width: data.width,
          height: data.height,
          rotationApplied: data.rotationApplied,
          method: data.method,
          croppedUrl: data.croppedUrl,
        });
      } else {
        setError(data?.message || 'AI microservice is offline. Start FastAPI on port 8000.');
      }
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to process document.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="bg-white rounded-3xl border border-slate-200 shadow-sm p-5 sm:p-7 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg sm:text-xl font-extrabold text-slate-900 flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-indigo-600" /> AI Document Cropper & Aligner
          </h2>
          <p className="text-xs text-slate-500">
            Powered by YOLOv8-Seg + OpenCV Perspective Warp + Tesseract Auto-Rotation + LAB Glare Reduction
          </p>
        </div>

        <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
          <input
            type="checkbox"
            checked={enhance}
            onChange={(e) => setEnhance(e.target.checked)}
            className="accent-indigo-600"
          />
          Reduce Glare (CLAHE)
        </label>
      </div>

      {/* Drag & Drop Zone */}
      <label
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          processFile(e.dataTransfer.files?.[0]);
        }}
        className={`flex flex-col items-center justify-center border-2 border-dashed rounded-2xl p-8 cursor-pointer transition ${
          dragging
            ? 'border-indigo-600 bg-indigo-50/70'
            : 'border-slate-300 hover:border-indigo-500 bg-slate-50/60'
        }`}
      >
        {loading ? (
          <div className="flex flex-col items-center gap-2 text-indigo-600">
            <Loader2 className="w-8 h-8 animate-spin" />
            <span className="text-sm font-bold">Detecting boundaries & flattening perspective...</span>
          </div>
        ) : (
          <>
            <Upload className="w-8 h-8 text-indigo-500 mb-2" />
            <span className="text-sm font-bold text-slate-700">
              Drag & drop Aadhaar, PAN, Voter ID, or Marksheet here
            </span>
            <span className="text-xs text-slate-400 mt-1">Supports JPG, PNG, WEBP up to 20MB</span>
          </>
        )}
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp"
          className="hidden"
          onChange={(e) => processFile(e.target.files?.[0])}
        />
      </label>

      {error && (
        <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Side-by-side Original vs AI Cropped Preview */}
      {(originalUrl || croppedUrl) && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5 pt-2">
          <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 space-y-2">
            <div className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Before (Original)
            </div>
            {originalUrl && (
              <img
                src={originalUrl}
                alt="Original Document"
                className="w-full max-h-80 object-contain rounded-xl bg-white border border-slate-200"
              />
            )}
          </div>

          <div className="rounded-2xl border border-indigo-200 bg-indigo-50/40 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-indigo-700">
                After (AI Cropped & Aligned)
              </span>
              {meta && (
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700">
                  {meta.width}×{meta.height} • Rot {meta.rotationApplied}°
                </span>
              )}
            </div>

            {croppedUrl ? (
              <>
                <img
                  src={croppedUrl}
                  alt="AI Cropped Document"
                  className="w-full max-h-80 object-contain rounded-xl bg-white border border-indigo-200 shadow-sm"
                />
                <div className="flex flex-wrap gap-2 pt-1">
                  <a
                    href={croppedUrl}
                    download="ai-cropped-document.jpg"
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold"
                  >
                    <Download className="w-4 h-4" /> Download Cropped
                  </a>
                  {onConfirm && (
                    <button
                      type="button"
                      onClick={() => onConfirm(croppedUrl, meta)}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold"
                    >
                      <CheckCircle2 className="w-4 h-4" /> Confirm & Use
                    </button>
                  )}
                </div>
              </>
            ) : (
              <div className="h-64 flex items-center justify-center text-xs text-slate-400">
                {loading ? 'Processing...' : 'Cropped preview will appear here'}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
