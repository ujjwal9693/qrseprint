import React, { useRef, useState, useEffect } from 'react';
import { Sparkles, Check, X, Move, Square } from 'lucide-react';

/**
 * Interactive Crop Modal with 2 modes:
 * 1. Perspective (4-Corner): Drag 4 independent corners [TL, TR, BR, BL] onto a tilted card -> flat A4 warp!
 * 2. Rectangle Box: Drag/resize standard rectangular box.
 */
export default function InteractiveCropModal({
  img,
  rawImg = null,
  initialCrop,
  initialQuad = null,
  onUseOriginal = null,
  onApply,
  onResetAi,
  onClose,
}) {
  const containerRef = useRef(null);
  const [mode, setMode] = useState(initialQuad ? 'perspective' : 'perspective');

  const cropToQuad = (c) => {
    if (!img || !c) {
      return [
        { x: 0.1, y: 0.1 },
        { x: 0.9, y: 0.1 },
        { x: 0.9, y: 0.9 },
        { x: 0.1, y: 0.9 },
      ];
    }
    const x1 = c.x / img.width;
    const y1 = c.y / img.height;
    const x2 = (c.x + c.w) / img.width;
    const y2 = (c.y + c.h) / img.height;
    return [
      { x: x1, y: y1 },
      { x: x2, y: y1 },
      { x: x2, y: y2 },
      { x: x1, y: y2 },
    ];
  };

  const [quad, setQuad] = useState(() => {
    if (Array.isArray(initialQuad) && initialQuad.length === 4 && img) {
      return initialQuad.map((p) => ({ x: p.x / img.width, y: p.y / img.height }));
    }
    return cropToQuad(initialCrop);
  });

  const [box, setBox] = useState(() => {
    if (!img || !initialCrop) return { x: 0.1, y: 0.1, w: 0.8, h: 0.8 };
    return {
      x: initialCrop.x / img.width,
      y: initialCrop.y / img.height,
      w: initialCrop.w / img.width,
      h: initialCrop.h / img.height,
    };
  });

  const [dragMode, setDragMode] = useState(null); // 'q0'..'q3' | 'move' | 'tl' | 'tr' | 'bl' | 'br' | 'draw'
  const [startPt, setStartPt] = useState({ x: 0, y: 0, box: null });
  const [imgSrc, setImgSrc] = useState('');

  useEffect(() => {
    if (!img) return;
    const c = document.createElement('canvas');
    const maxW = 900;
    const scale = Math.min(1, maxW / img.width);
    c.width = Math.round(img.width * scale);
    c.height = Math.round(img.height * scale);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    setImgSrc(c.toDataURL('image/jpeg', 0.9));
  }, [img]);

  const getRelPoint = (e) => {
    const rect = containerRef.current.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
    };
  };

  const handlePointerDown = (e, dMode) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = getRelPoint(e);
    setDragMode(dMode);
    setStartPt({ x: pt.x, y: pt.y, box: { ...box } });
    if (dMode === 'draw' && mode === 'rect') {
      setBox({ x: pt.x, y: pt.y, w: 0.02, h: 0.02 });
    }
  };

  const handlePointerMove = (e) => {
    if (!dragMode) return;
    const pt = getRelPoint(e);

    if (dragMode.startsWith('q')) {
      const idx = parseInt(dragMode.slice(1), 10);
      setQuad((prev) => prev.map((p, i) => (i === idx ? { x: pt.x, y: pt.y } : p)));
      return;
    }

    const dx = pt.x - startPt.x;
    const dy = pt.y - startPt.y;
    const b = startPt.box;
    const minSize = 0.08;

    if (dragMode === 'draw' && mode === 'rect') {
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

  const handlePointerUp = () => setDragMode(null);

  const handleSave = () => {
    if (mode === 'perspective') {
      const absQuad = quad.map((p) => ({
        x: Math.round(p.x * img.width),
        y: Math.round(p.y * img.height),
      }));
      const xs = absQuad.map((p) => p.x);
      const ys = absQuad.map((p) => p.y);
      const minX = Math.min(...xs);
      const minY = Math.min(...ys);
      onApply({
        x: minX,
        y: minY,
        w: Math.max(20, Math.max(...xs) - minX),
        h: Math.max(20, Math.max(...ys) - minY),
        quad: absQuad,
        detected: false,
      });
    } else {
      onApply({
        x: Math.round(box.x * img.width),
        y: Math.round(box.y * img.height),
        w: Math.max(20, Math.round(box.w * img.width)),
        h: Math.max(20, Math.round(box.h * img.height)),
        quad: null,
        detected: false,
      });
    }
  };

  const cornerLabels = ['TL', 'TR', 'BR', 'BL'];

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-2 sm:p-6 overflow-y-auto">
      <div className="bg-white text-slate-900 rounded-2xl sm:rounded-3xl max-w-2xl w-full max-h-[94dvh] overflow-y-auto p-4 sm:p-6 space-y-3 sm:space-y-4 shadow-2xl my-auto">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-extrabold text-base sm:text-lg flex items-center gap-2">
              <span>AI Crop Preview &amp; Custom Edit</span>
              <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 font-bold">
                Auto-Cropped
              </span>
            </h3>
            <p className="text-xs text-slate-500">
              {mode === 'perspective'
                ? 'Check the cropped area or drag the 4 corner dots (TL, TR, BR, BL), then tap Save.'
                : 'Drag corners to resize or draw a rectangle, then tap Save.'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <div className="inline-flex rounded-xl bg-slate-100 p-1 text-xs font-bold">
              <button
                type="button"
                onClick={() => setMode('perspective')}
                className={`px-2.5 py-1 rounded-lg inline-flex items-center gap-1 ${
                  mode === 'perspective' ? 'bg-indigo-600 text-white' : 'text-slate-600'
                }`}
              >
                <Move className="w-3.5 h-3.5" /> 4-Corner Perspective
              </button>
              <button
                type="button"
                onClick={() => setMode('rect')}
                className={`px-2.5 py-1 rounded-lg inline-flex items-center gap-1 ${
                  mode === 'rect' ? 'bg-indigo-600 text-white' : 'text-slate-600'
                }`}
              >
                <Square className="w-3.5 h-3.5" /> Rectangle
              </button>
            </div>
            <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-slate-100">
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="w-full min-h-[220px] shrink-0 bg-slate-900 rounded-2xl overflow-hidden flex items-center justify-center p-2">
          <div
            ref={containerRef}
            onPointerDown={(e) => mode === 'rect' && handlePointerDown(e, 'draw')}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            className="relative inline-block select-none touch-none max-w-full"
          >
            {imgSrc ? (
              <img
                src={imgSrc}
                alt="Crop Target"
                draggable={false}
                className="block max-w-full max-h-[50dvh] w-auto h-auto pointer-events-none"
              />
            ) : (
              <div className="w-48 h-36 flex items-center justify-center text-xs text-slate-400">
                Loading preview...
              </div>
            )}

          {mode === 'perspective' ? (
            <>
              <svg
                viewBox="0 0 100 100"
                preserveAspectRatio="none"
                className="absolute inset-0 w-full h-full pointer-events-none"
              >
                <polygon
                  points={quad.map((p) => `${p.x * 100},${p.y * 100}`).join(' ')}
                  fill="rgba(6, 182, 212, 0.14)"
                  stroke="#22d3ee"
                  strokeWidth="0.6"
                />
              </svg>
              {quad.map((pt, idx) => (
                <div
                  key={idx}
                  onPointerDown={(e) => handlePointerDown(e, `q${idx}`)}
                  style={{
                    left: `${pt.x * 100}%`,
                    top: `${pt.y * 100}%`,
                    transform: 'translate(-50%, -50%)',
                  }}
                  className="absolute w-7 h-7 rounded-full bg-cyan-400/90 border-2 border-white shadow-lg flex items-center justify-center text-[9px] font-extrabold text-slate-900 cursor-grab active:cursor-grabbing"
                >
                  {cornerLabels[idx]}
                </div>
              ))}
            </>
          ) : (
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
              <div onPointerDown={(e) => handlePointerDown(e, 'tl')} className="absolute -top-2 -left-2 w-4 h-4 bg-white border-2 border-indigo-600 rounded-full cursor-nwse-resize" />
              <div onPointerDown={(e) => handlePointerDown(e, 'tr')} className="absolute -top-2 -right-2 w-4 h-4 bg-white border-2 border-indigo-600 rounded-full cursor-nesw-resize" />
              <div onPointerDown={(e) => handlePointerDown(e, 'bl')} className="absolute -bottom-2 -left-2 w-4 h-4 bg-white border-2 border-indigo-600 rounded-full cursor-nesw-resize" />
              <div onPointerDown={(e) => handlePointerDown(e, 'br')} className="absolute -bottom-2 -right-2 w-4 h-4 bg-white border-2 border-indigo-600 rounded-full cursor-nwse-resize" />
            </div>
          )}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                const ai = onResetAi();
                if (ai && img) {
                  setQuad(cropToQuad(ai));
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
            {onUseOriginal && rawImg && (
              <button
                type="button"
                onClick={() => {
                  const origBounds = onUseOriginal();
                  if (origBounds && rawImg) {
                    setQuad(
                      [
                        { x: origBounds.x / rawImg.width, y: origBounds.y / rawImg.height },
                        { x: (origBounds.x + origBounds.w) / rawImg.width, y: origBounds.y / rawImg.height },
                        { x: (origBounds.x + origBounds.w) / rawImg.width, y: (origBounds.y + origBounds.h) / rawImg.height },
                        { x: origBounds.x / rawImg.width, y: (origBounds.y + origBounds.h) / rawImg.height },
                      ]
                    );
                    setBox({
                      x: origBounds.x / rawImg.width,
                      y: origBounds.y / rawImg.height,
                      w: origBounds.w / rawImg.width,
                      h: origBounds.h / rawImg.height,
                    });
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-xs font-bold"
              >
                Crop from Original Image
              </button>
            )}
          </div>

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
              <Check className="w-4 h-4" /> Save &amp; Confirm Crop
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
