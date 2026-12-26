import * as pdfjsLib from 'pdfjs-dist';

// Use CDN worker for Vite compatibility
pdfjsLib.GlobalWorkerOptions.workerSrc = `https://unpkg.com/pdfjs-dist@${pdfjsLib.version}/build/pdf.worker.min.mjs`;

/**
 * Parses a page range string like "all", "1-3", "1,3,5", "1-2, 4-5"
 * and returns { count, pages: Set<number> } clamped to [1..totalPages].
 */
export function parsePageRange(rangeStr, totalPages = 1) {
  const maxP = Math.max(1, Number(totalPages) || 1);
  const raw = String(rangeStr || 'all').trim().toLowerCase();
  if (!raw || raw === 'all') {
    const all = new Set();
    for (let i = 1; i <= maxP; i++) all.add(i);
    return { count: maxP, pages: all };
  }

  const pages = new Set();
  for (const part of raw.split(',')) {
    const token = part.trim();
    if (!token) continue;
    if (token.includes('-')) {
      const [aStr, bStr] = token.split('-');
      const a = parseInt(aStr, 10);
      const b = parseInt(bStr, 10);
      if (!Number.isNaN(a) && !Number.isNaN(b)) {
        const start = Math.max(1, Math.min(a, b));
        const end = Math.min(maxP, Math.max(a, b));
        for (let p = start; p <= end; p++) pages.add(p);
      }
    } else {
      const p = parseInt(token, 10);
      if (!Number.isNaN(p) && p >= 1 && p <= maxP) {
        pages.add(p);
      }
    }
  }

  if (pages.size === 0) {
    const all = new Set();
    for (let i = 1; i <= maxP; i++) all.add(i);
    return { count: maxP, pages: all };
  }

  return { count: pages.size, pages };
}

export async function loadPdfDocument(file) {
  const arrayBuffer = await file.arrayBuffer();
  return pdfjsLib.getDocument({ data: arrayBuffer }).promise;
}

export async function renderPdfPage(pdfDoc, pageNum = 1) {
  const safePage = Math.max(1, Math.min(pdfDoc.numPages || 1, pageNum));
  const page = await pdfDoc.getPage(safePage);
  const viewport = page.getViewport({ scale: 0.75 });
  const canvas = document.createElement('canvas');
  canvas.width = viewport.width;
  canvas.height = viewport.height;
  const ctx = canvas.getContext('2d');
  await page.render({ canvasContext: ctx, viewport }).promise;
  return canvas.toDataURL('image/png');
}

export async function analyzePdfFile(file) {
  try {
    const pdfDoc = await loadPdfDocument(file);
    const numPages = pdfDoc.numPages || 1;
    const previewUrl = await renderPdfPage(pdfDoc, 1);
    return {
      pageCount: numPages,
      previewUrl,
      pdfDoc,
    };
  } catch (err) {
    console.warn('PDF parse fallback:', err);
    return { pageCount: 1, previewUrl: null, pdfDoc: null };
  }
}
