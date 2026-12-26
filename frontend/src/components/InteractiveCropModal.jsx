import React, { useRef, useState, useEffect } from 'react';
import { Sparkles, Check, X, Move, Square, Loader2 } from 'lucide-react';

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
  const loupeRef = useRef(null);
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
  const [imgSrc, setImgSrc] = useState(() => (img?.src ? img.src : ''));
  const [saving, setSaving] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [loupePt, setLoupePt] = useState(null);

  const imgToDataUrl = (imageObj) => {
    try {
      const c = document.createElement('canvas');
      const maxW = 800;
      const scale = Math.min(1, maxW / Math.max(1, imageObj.width));
      c.width = Math.max(1, Math.round(imageObj.width * scale));
      c.height = Math.max(1, Math.round(imageObj.height * scale));
      c.getContext('2d').drawImage(imageObj, 0, 0, c.width, c.height);
      return c.toDataURL('image/jpeg', 0.88);
    } catch (_) {
      return '';
    }
  };

  useEffect(() => {
    if (!img) return;
    if (img.src) {
      setImgSrc(img.src);
      return;
    }
    setImgSrc(imgToDataUrl(img));
  }, [img]);

  const getRelPoint = (e) => {
    const rect = containerRef.current.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
    };
  };

  const isCornerDrag = (dMode) =>
    dMode && (dMode.startsWith('q') || ['tl', 'tr', 'bl', 'br'].includes(dMode));

  useEffect(() => {
    if (!loupePt || !img || !loupeRef.current) return;
    const canvas = loupeRef.current;
    const ctx = canvas.getContext('2d');
    const size = canvas.width;
    const half = size / 2;
    const zoom = 2.6;
    const srcSpanW = (img.width * 0.28) / zoom;
    const srcSpanH = srcSpanW;
    const cx = loupePt.x * img.width;
    const cy = loupePt.y * img.height;

    ctx.clearRect(0, 0, size, size);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, size, size);

    ctx.drawImage(
      img,
      cx - srcSpanW / 2,
      cy - srcSpanH / 2,
      srcSpanW,
      srcSpanH,
      0,
      0,
      size,
      size
    );

    // Crosshair target at exact corner pixel
    ctx.strokeStyle = 'rgba(34, 211, 238, 0.95)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(half - 12, half);
    ctx.lineTo(half + 12, half);
    ctx.moveTo(half, half - 12);
    ctx.lineTo(half, half + 12);
    ctx.stroke();

    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(half, half, 4, 0, Math.PI * 2);
    ctx.stroke();
  }, [loupePt, img]);

  const handlePointerDown = (e, dMode) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = getRelPoint(e);
    setDragMode(dMode);
    setStartPt({ x: pt.x, y: pt.y, box: { ...box } });
    if (isCornerDrag(dMode)) {
      setLoupePt(pt);
    }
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
      setLoupePt(pt);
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
      setLoupePt({ x: nx, y: ny });
    } else if (dragMode === 'tr') {
      const ny = Math.max(0, Math.min(b.y + b.h - minSize, b.y + dy));
      const nw = Math.max(minSize, Math.min(1 - b.x, b.w + dx));
      setBox({ x: b.x, y: ny, w: nw, h: b.y + b.h - ny });
      setLoupePt({ x: b.x + nw, y: ny });
    } else if (dragMode === 'bl') {
      const nx = Math.max(0, Math.min(b.x + b.w - minSize, b.x + dx));
      const nh = Math.max(minSize, Math.min(1 - b.y, b.h + dy));
      setBox({ x: nx, y: b.y, w: b.x + b.w - nx, h: nh });
      setLoupePt({ x: nx, y: b.y + nh });
    } else if (dragMode === 'br') {
      const nw = Math.max(minSize, Math.min(1 - b.x, b.w + dx));
      const nh = Math.max(minSize, Math.min(1 - b.y, b.h + dy));
      setBox({ x: b.x, y: b.y, w: nw, h: nh });
      setLoupePt({ x: b.x + nw, y: b.y + nh });
    }
  };

  const handlePointerUp = () => {
    setDragMode(null);
    setLoupePt(null);
  };

  const handleSave = () => {
    if (saving || !img) return;
    setSaving(true);
    requestAnimationFrame(() => {
      setTimeout(() => {
        try {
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
        } catch (err) {
          console.error('Crop save error:', err);
          setSaving(false);
        }
      }, 16);
    });
  };

  const cornerLabels = ['TL', 'TR', 'BR', 'BL'];

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-2 sm:p-6 overflow-y-auto">
      <div className="bg-white text-slate-900 rounded-2xl sm:rounded-3xl max-w-2xl w-full max-h-[94dvh] overflow-y-auto p-4 sm:p-6 space-y-3 sm:space-y-4 shadow-2xl my-auto">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-extrabold text-base sm:text-lg flex items-center gap-2">
              <span>AI क्रॉप प्रीव्यू</span>
              <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 font-bold">
                ऑटो-क्रॉप
              </span>
            </h3>
            <p className="text-xs text-slate-600">
              {mode === 'perspective'
                ? 'कोनों (TL, TR, BR, BL) से पकड़कर एरिया सेलेक्ट करें और सेव करें।'
                : 'बॉक्स के कोनों से पकड़कर एरिया चुनें और सेव करें।'}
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
                <Move className="w-3.5 h-3.5" /> 4-कोना
              </button>
              <button
                type="button"
                onClick={() => setMode('rect')}
                className={`px-2.5 py-1 rounded-lg inline-flex items-center gap-1 ${
                  mode === 'rect' ? 'bg-indigo-600 text-white' : 'text-slate-600'
                }`}
              >
                <Square className="w-3.5 h-3.5" /> बॉक्स
              </button>
            </div>
            <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-slate-100" aria-label="Close">
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="relative w-full min-h-[220px] shrink-0 bg-slate-900 rounded-2xl overflow-hidden flex items-center justify-center p-2">
          {loupePt && (
            <div
              className={`absolute top-2.5 z-30 pointer-events-none rounded-full border-2 border-cyan-400 shadow-2xl overflow-hidden bg-slate-950 ${
                loupePt.x < 0.5 ? 'right-2.5' : 'left-2.5'
              }`}
            >
              <canvas ref={loupeRef} width={96} height={96} className="block w-24 h-24" />
            </div>
          )}
          <div
            ref={containerRef}
            onPointerDown={(e) => mode === 'rect' && handlePointerDown(e, 'draw')}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            className="relative inline-block select-none touch-none max-w-full"
          >
            {imgSrc ? (
              <img
                src={imgSrc}
                alt="Crop Target"
                draggable={false}
                onError={() => {
                  if (img) {
                    const fallback = imgToDataUrl(img);
                    if (fallback && fallback !== imgSrc) setImgSrc(fallback);
                  }
                }}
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
          <button
            type="button"
            disabled={saving || actionBusy}
            onClick={() => {
              if (saving || actionBusy) return;
              setActionBusy(true);
              requestAnimationFrame(() => {
                try {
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
                } finally {
                  setActionBusy(false);
                }
              });
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 disabled:opacity-50 text-xs font-bold"
          >
            <Sparkles className="w-3.5 h-3.5 text-indigo-600" /> AI रीसेट
          </button>

          {onUseOriginal && rawImg && (
            <button
              type="button"
              disabled={saving || actionBusy}
              onClick={() => {
                if (saving || actionBusy) return;
                setActionBusy(true);
                requestAnimationFrame(() => {
                  try {
                    const origBounds = onUseOriginal();
                    if (origBounds && rawImg) {
                      setQuad([
                        { x: origBounds.x / rawImg.width, y: origBounds.y / rawImg.height },
                        { x: (origBounds.x + origBounds.w) / rawImg.width, y: origBounds.y / rawImg.height },
                        { x: (origBounds.x + origBounds.w) / rawImg.width, y: (origBounds.y + origBounds.h) / rawImg.height },
                        { x: origBounds.x / rawImg.width, y: (origBounds.y + origBounds.h) / rawImg.height },
                      ]);
                      setBox({
                        x: origBounds.x / rawImg.width,
                        y: origBounds.y / rawImg.height,
                        w: origBounds.w / rawImg.width,
                        h: origBounds.h / rawImg.height,
                      });
                    }
                  } finally {
                    setActionBusy(false);
                  }
                });
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-amber-50 hover:bg-amber-100 disabled:opacity-50 text-amber-800 border border-amber-200 text-xs font-bold"
            >
              ओरिजिनल से चुनें
            </button>
          )}

          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-5 py-2.5 rounded-xl bg-[#075E54] hover:bg-[#064e46] disabled:opacity-75 disabled:cursor-not-allowed text-white text-xs font-bold shadow-sm"
          >
            {saving ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" /> सेव हो रहा है...
              </>
            ) : (
              <>
                <Check className="w-4 h-4" /> सेव करें
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
