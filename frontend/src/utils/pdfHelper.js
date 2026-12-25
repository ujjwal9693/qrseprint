import * as pdfjsLib from 'pdfjs-dist';

// Use CDN worker for Vite compatibility
pdfjsLib.GlobalWorkerOptions.workerSrc = `https://unpkg.com/pdfjs-dist@${pdfjsLib.version}/build/pdf.worker.min.mjs`;

export async function analyzePdfFile(file) {
  try {
    const arrayBuffer = await file.arrayBuffer();
    const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
    const numPages = pdf.numPages || 1;

    // Render first page thumbnail for preview
    const page = await pdf.getPage(1);
    const viewport = page.getViewport({ scale: 0.6 });
    const canvas = document.createElement('canvas');
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    const ctx = canvas.getContext('2d');
    await page.render({ canvasContext: ctx, viewport }).promise;

    return {
      pageCount: numPages,
      previewUrl: canvas.toDataURL('image/png'),
    };
  } catch (err) {
    console.warn('PDF parse fallback:', err);
    return { pageCount: 1, previewUrl: null };
  }
}
