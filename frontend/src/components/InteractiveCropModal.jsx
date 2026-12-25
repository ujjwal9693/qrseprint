import React, { useRef, useState, useEffect } from 'react';
import { Sparkles, Check, X } from 'lucide-react';

/**
 * Interactive drag-to-select & corner-resize custom crop modal.
 * Supports both mouse and mobile touch via Pointer Events.
 */
export default function InteractiveCropModal({
  img,
  initialCrop,
  onApply,
  onResetAi,
  onClose,
}) {
  const containerRef = useRef(null);
  const [box, setBox] = useState(() => {
    if (!img || !initialCrop) return { x: 0.1, y: 0.1, w: 0.8, h: 0.8 };
    return {
      x: initialCrop.x / img.width,
      y: initialCrop.y / img.height,
      w: initialCrop.w / img.width,
      h: initialCrop.h / img.height,
    };
  });
  const [dragMode, setDragMode] = useState(null); // 'move' | 'tl' | 'tr' | 'bl' | 'br' | 'draw'
  const [startPt, setStartPt] = useState({ x: 0, y: 0, box: null });

  const imgSrcRef = useRef('');
  const [imgSrc, setImgSrc] = useState('');

  useEffect(() => {
    if (!img) return;
    const c = document.createElement('canvas');
    const maxW = 900;
    const scale = Math.min(1, maxW / img.width);
    c.width = Math.round(img.width * scale);
    c.height = Math.round(img.height * scale);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    const url = c.toDataURL('image/jpeg', 0.9);
    imgSrcRef.current = url;
    setImgSrc(url);
  }, [img]);

  const getRelPoint = (e) => {
    const rect = containerRef.current.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
    };
  };

  const handlePointerDown = (e, mode) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = getRelPoint(e);
    setDragMode(mode);
    setStartPt({ x: pt.x, y: pt.y, box: { ...box } });
    if (mode === 'draw') {
      setBox({ x: pt.x, y: pt.y, w: 0.02, h: 0.02 });
    }
  };

  const handlePointerMove = (e) => {
    if (!dragMode) return;
    const pt = getRelPoint(e);
    const dx = pt.x - startPt.x;
    const dy = pt.y - startPt.y;
    const b = startPt.box;
    const minSize = 0.08;

    if (dragMode === 'draw') {
      const nx = Math.min(startPt.x, pt.x);
      const ny = Math.min(startPt.y, pt.y);
      const nw = Math.max(minSize, Math.abs(dx));
      const nh = Math.max(minSize, Math.abs(dy));
      setBox({
        x: Math.max(0, Math.min(1 - nw, nx)),
        y: Math.max(0, Math.min(1 - nh, ny)),
        w: Math.min(1 - nx, nw),
        h: Math.min(1 - ny, nh),
      });
    } else if (dragMode === 'move') {
      setBox({
        ...b,
        x: Math.max(0, Math.min(1 - b.w, b.x + dx)),
        y: Math.max(0, Math.min(1 - b.h, b.y + dy)),
      });
    } else if (dragMode === 'tl') {
      const nx = Math.max(0, Math.min(b.x + b.w - minSize, b.x + dx));
      const ny = Math.max(0, Math.min(b.y + b.h - minSize, b.y + dy));
      setBox({ x: nx, y: ny, w: b.x + b.w - nx, h: b.y + b.h - ny });
    } else if (dragMode === 'tr') {
      const ny = Math.max(0, Math.min(b.y + b.h - minSize, b.y + dy));
      const nw = Math.max(minSize, Math.min(1 - b.x, b.w + dx));
      setBox({ x: b.x, y: ny, w: nw, h: b.y + b.h - ny });
    } else if (dragMode === 'bl') {
      const nx = Math.max(0, Math.min(b.x + b.w - minSize, b.x + dx));
      const nh = Math.max(minSize, Math.min(1 - b.y, b.h + dy));
      setBox({ x: nx, y: b.y, w: b.x + b.w - nx, h: nh });
    } else if (dragMode === 'br') {
      const nw = Math.max(minSize, Math.min(1 - b.x, b.w + dx));
      const nh = Math.max(minSize, Math.min(1 - b.y, b.h + dy));
      setBox({ x: b.x, y: b.y, w: nw, h: nh });
    }
  };

  const handlePointerUp = () => {
    setDragMode(null);
  };

  const handleSave = () => {
    onApply({
      x: Math.round(box.x * img.width),
      y: Math.round(box.y * img.height),
      w: Math.max(20, Math.round(box.w * img.width)),
      h: Math.max(20, Math.round(box.h * img.height)),
      detected: false,
    });
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-3 sm:p-6">
      <div className="bg-white text-slate-900 rounded-3xl max-w-2xl w-full p-4 sm:p-6 space-y-4 shadow-2xl">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="font-extrabold text-base sm:text-lg">Select Custom Crop Area</h3>
            <p className="text-xs text-slate-500">
              Drag corners to resize, drag inside to move, or draw a new box.
            </p>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-slate-100">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div
          ref={containerRef}
          onPointerDown={(e) => handlePointerDown(e, 'draw')}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          className="relative w-full max-h-[60vh] bg-slate-900 rounded-2xl overflow-hidden select-none touch-none flex items-center justify-center"
        >
          {imgSrc && (
            <img
              src={imgSrc}
              alt="Crop Target"
              draggable={false}
              className="w-full h-auto max-h-[60vh] object-contain pointer-events-none"
            />
          )}

          {/* Selected Crop Rectangle */}
          <div
            onPointerDown={(e) => handlePointerDown(e, 'move')}
            style={{
              left: `${box.x * 100}%`,
              top: `${box.y * 100}%`,
              width: `${box.w * 100}%`,
              height: `${box.h * 100}%`,
              boxShadow: '0 0 0 9999px rgba(0, 0, 0, 0.55)',
            }}
            className="absolute border-2 border-cyan-400 cursor-move"
          >
            {/* 4 Corner Handles */}
            <div
              onPointerDown={(e) => handlePointerDown(e, 'tl')}
              className="absolute -top-2 -left-2 w-4 h-4 bg-white border-2 border-indigo-600 rounded-full cursor-nwse-resize"
            />
            <div
              onPointerDown={(e) => handlePointerDown(e, 'tr')}
              className="absolute -top-2 -right-2 w-4 h-4 bg-white border-2 border-indigo-600 rounded-full cursor-nesw-resize"
            />
            <div
              onPointerDown={(e) => handlePointerDown(e, 'bl')}
              className="absolute -bottom-2 -left-2 w-4 h-4 bg-white border-2 border-indigo-600 rounded-full cursor-nesw-resize"
            />
            <div
              onPointerDown={(e) => handlePointerDown(e, 'br')}
              className="absolute -bottom-2 -right-2 w-4 h-4 bg-white border-2 border-indigo-600 rounded-full cursor-nwse-resize"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <button
            type="button"
            onClick={() => {
              const ai = onResetAi();
              if (ai && img) {
                setBox({
                  x: ai.x / img.width,
                  y: ai.y / img.height,
                  w: ai.w / img.width,
                  h: ai.h / img.height,
                });
              }
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-xs font-bold"
          >
            <Sparkles className="w-3.5 h-3.5 text-indigo-600" /> Reset to AI Auto-Crop
          </button>

          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-bold"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSave}
              className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold"
            >
              <Check className="w-4 h-4" /> Apply Custom Crop
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
