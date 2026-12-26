// Smart AI Document / ID Card Auto-Crop (Sobel Edge-Energy Projection)
// + Pixel-Level Histogram Auto-Levels, Auto-Gamma, Brightness/Contrast Mixing & Unsharp Mask
// A4 dimensions: 210mm x 297mm | Standard ID Card (Aadhaar / CR80): 85.6mm x 53.98mm

export const A4_WIDTH_PX = 1240; // 150 DPI A4 width
export const A4_HEIGHT_PX = 1754; // 150 DPI A4 height

export const CARD_WIDTH_PX = Math.round((85.6 / 210) * A4_WIDTH_PX); // ~505px
export const CARD_HEIGHT_PX = Math.round((53.98 / 297) * A4_HEIGHT_PX); // ~319px

export const PASSPORT_W_PX = Math.round((35 / 210) * A4_WIDTH_PX); // ~207px
export const PASSPORT_H_PX = Math.round((45 / 297) * A4_HEIGHT_PX); // ~266px

export function loadImageFromFile(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const maxDim = 1600;
      if (img.width <= maxDim && img.height <= maxDim) {
        resolve(img);
        return;
      }
      // Downscale huge mobile camera photos (12MP/48MP) once so crop modal & A4 rendering stay instant
      try {
        const scale = maxDim / Math.max(img.width, img.height);
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(img.width * scale));
        c.height = Math.max(1, Math.round(img.height * scale));
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        c.toBlob(
          (blob) => {
            if (!blob) {
              resolve(img);
              return;
            }
            const resizedUrl = URL.createObjectURL(blob);
            const resizedImg = new Image();
            resizedImg.onload = () => {
              URL.revokeObjectURL(url);
              resolve(resizedImg);
            };
            resizedImg.onerror = () => resolve(img);
            resizedImg.src = resizedUrl;
          },
          'image/jpeg',
          0.92
        );
      } catch (_) {
        resolve(img);
      }
    };
    img.onerror = (err) => {
      URL.revokeObjectURL(url);
      reject(err);
    };
    img.src = url;
  });
}

/**
 * Smart Document / ID Card Detector:
 * 1. Detects solid rectangular card borders (like e-Aadhaar / PAN / Voter ID frames)
 *    and removes outer dashed scissor lines or leftover slivers from adjacent cards.
 * 2. If a wide dual-card image (Front + Back side-by-side) is uploaded, picks the
 *    requested side ('front' = left card, 'back' = right card).
 * 3. Falls back to Sobel Edge-Energy Projection for borderless/camera photos.
 */
export function autoDetectCardBounds(img, options = {}) {
  const { side = 'front', cardPreset = 'aadhaar' } = options;
  const sampleW = 360;
  const scale = sampleW / img.width;
  const sampleH = Math.max(1, Math.round(img.height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = sampleW;
  canvas.height = sampleH;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, 0, 0, sampleW, sampleH);

  const { data } = ctx.getImageData(0, 0, sampleW, sampleH);
  const gray = new Float32Array(sampleW * sampleH);

  for (let i = 0; i < sampleW * sampleH; i++) {
    const idx = i * 4;
    gray[i] = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
  }

  // --- Reference-Trained PAN Card Sky-Blue Region Matcher ---
  if (cardPreset === 'pan') {
    const rowBlue = new Float32Array(sampleH);
    const colBlue = new Float32Array(sampleW);
    let blueCount = 0;
    for (let y = 0; y < sampleH; y++) {
      for (let x = 0; x < sampleW; x++) {
        const idx = (y * sampleW + x) * 4;
        const r = data[idx], g = data[idx + 1], b = data[idx + 2];
        // PAN card cyan/sky-blue signature
        if (b > r + 14 && g > r + 6 && b > 105) {
          rowBlue[y]++;
          colBlue[x]++;
          blueCount++;
        }
      }
    }
    if (blueCount > sampleW * sampleH * 0.08) {
      let maxRB = 1, maxCB = 1;
      for (let y = 0; y < sampleH; y++) if (rowBlue[y] > maxRB) maxRB = rowBlue[y];
      for (let x = 0; x < sampleW; x++) if (colBlue[x] > maxCB) maxCB = colBlue[x];
      let bMinY = 0, bMaxY = sampleH - 1, bMinX = 0, bMaxX = sampleW - 1;
      while (bMinY < sampleH - 1 && rowBlue[bMinY] < maxRB * 0.22) bMinY++;
      while (bMaxY > bMinY && rowBlue[bMaxY] < maxRB * 0.22) bMaxY--;
      while (bMinX < sampleW - 1 && colBlue[bMinX] < maxCB * 0.22) bMinX++;
      while (bMaxX > bMinX && colBlue[bMaxX] < maxCB * 0.22) bMaxX--;

      const bw = bMaxX - bMinX;
      const bh = bMaxY - bMinY;
      if (bw > sampleW * 0.25 && bh > sampleH * 0.18) {
        const rx = Math.max(0, Math.round((bMinX / sampleW) * img.width));
        const ry = Math.max(0, Math.round((bMinY / sampleH) * img.height));
        const rw = Math.min(img.width - rx, Math.round((bw / sampleW) * img.width));
        const rh = Math.min(img.height - ry, Math.round((bh / sampleH) * img.height));
        const autoRotate = rh > rw * 1.15 ? 90 : 0;
        return { x: rx, y: ry, w: rw, h: rh, detected: true, autoRotate };
      }
    }
  }

  // --- Step B: Connected-Component Grid Card Finder (ignores detached tables/watermarks!) ---
  const rowEnergy = new Float32Array(sampleH);
  const colEnergy = new Float32Array(sampleW);
  const edgeMap = new Float32Array(sampleW * sampleH);

  for (let y = 1; y < sampleH - 1; y++) {
    for (let x = 1; x < sampleW - 1; x++) {
      const idx = y * sampleW + x;
      const gx =
        -gray[idx - sampleW - 1] +
        gray[idx - sampleW + 1] -
        2 * gray[idx - 1] +
        2 * gray[idx + 1] -
        gray[idx + sampleW - 1] +
        gray[idx + sampleW + 1];
      const gy =
        -gray[idx - sampleW - 1] -
        2 * gray[idx - sampleW] -
        gray[idx - sampleW + 1] +
        gray[idx + sampleW - 1] +
        2 * gray[idx + sampleW] +
        gray[idx + sampleW + 1];
      const mag = Math.min(255, Math.abs(gx) + Math.abs(gy));
      const val = mag > 42 ? mag : 0;
      edgeMap[idx] = val;
      rowEnergy[y] += val;
      colEnergy[x] += val;
    }
  }

  // Build coarse 24x24 grid to isolate the main card cluster & ignore detached wood/watermarks
  const gridCols = 24;
  const gridRows = 24;
  const cellW = sampleW / gridCols;
  const cellH = sampleH / gridRows;
  const gridDensity = new Float32Array(gridCols * gridRows);
  let maxCell = 1;

  for (let gy = 0; gy < gridRows; gy++) {
    const y0 = Math.floor(gy * cellH);
    const y1 = Math.min(sampleH - 1, Math.floor((gy + 1) * cellH));
    for (let gx = 0; gx < gridCols; gx++) {
      const x0 = Math.floor(gx * cellW);
      const x1 = Math.min(sampleW - 1, Math.floor((gx + 1) * cellW));
      let sum = 0;
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          sum += edgeMap[y * sampleW + x];
        }
      }
      const density = sum / Math.max(1, (y1 - y0) * (x1 - x0));
      gridDensity[gy * gridCols + gx] = density;
      if (density > maxCell) maxCell = density;
    }
  }

  // Find connected components of active cells (8-connected)
  const cellThresh = maxCell * 0.14;
  const visited = new Uint8Array(gridCols * gridRows);
  const components = [];

  for (let gy = 0; gy < gridRows; gy++) {
    for (let gx = 0; gx < gridCols; gx++) {
      const startIdx = gy * gridCols + gx;
      if (visited[startIdx] || gridDensity[startIdx] < cellThresh) continue;

      const queue = [[gx, gy]];
      visited[startIdx] = 1;
      let minGX = gx, maxGX = gx, minGY = gy, maxGY = gy, count = 0, score = 0;

      while (queue.length > 0) {
        const [cx, cy] = queue.shift();
        count++;
        score += gridDensity[cy * gridCols + cx];
        // Slight center-preference so central card beats edge watermarks/tables
        const distCenter = Math.hypot((cx + 0.5) / gridCols - 0.5, (cy + 0.5) / gridRows - 0.5);
        if (distCenter < 0.35) score += maxCell * 0.4;

        if (cx < minGX) minGX = cx;
        if (cx > maxGX) maxGX = cx;
        if (cy < minGY) minGY = cy;
        if (cy > maxGY) maxGY = cy;

        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const nx = cx + dx, ny = cy + dy;
            if (nx >= 0 && nx < gridCols && ny >= 0 && ny < gridRows) {
              const nIdx = ny * gridCols + nx;
              if (!visited[nIdx] && gridDensity[nIdx] >= cellThresh) {
                visited[nIdx] = 1;
                queue.push([nx, ny]);
              }
            }
          }
        }
      }

      if (count >= 4) {
        components.push({ minGX, maxGX, minGY, maxGY, count, score });
      }
    }
  }

  let minY = 0, maxY = sampleH - 1, minX = 0, maxX = sampleW - 1;
  if (components.length > 0) {
    // Pick highest-scoring component (the main ID card)
    const best = components.reduce((a, b) => (b.score > a.score ? b : a), components[0]);
    minX = Math.max(0, Math.floor(best.minGX * cellW));
    maxX = Math.min(sampleW - 1, Math.ceil((best.maxGX + 1) * cellW));
    minY = Math.max(0, Math.floor(best.minGY * cellH));
    maxY = Math.min(sampleH - 1, Math.ceil((best.maxGY + 1) * cellH));
  } else {
    let maxRow = 1, maxCol = 1;
    for (let y = 0; y < sampleH; y++) if (rowEnergy[y] > maxRow) maxRow = rowEnergy[y];
    for (let x = 0; x < sampleW; x++) if (colEnergy[x] > maxCol) maxCol = colEnergy[x];
    while (minY < sampleH - 1 && rowEnergy[minY] < maxRow * 0.04) minY++;
    while (maxY > minY && rowEnergy[maxY] < maxRow * 0.04) maxY--;
    while (minX < sampleW - 1 && colEnergy[minX] < maxCol * 0.04) minX++;
    while (maxX > minX && colEnergy[maxX] < maxCol * 0.04) maxX--;
  }

  // --- Step C: Anti-alias-proof solid vertical border detector over [minY..maxY] ---
  // Checks 3px neighborhood min gray < 168 so thin 1px borders aren't lost to downscale blur
  const activeH = Math.max(1, maxY - minY + 1);
  const colLineRatio = new Float32Array(sampleW);
  for (let x = 1; x < sampleW - 1; x++) {
    let darkRows = 0;
    for (let y = minY; y <= maxY; y++) {
      const rowOff = y * sampleW;
      const m = Math.min(gray[rowOff + x - 1], gray[rowOff + x], gray[rowOff + x + 1]);
      if (m < 175) darkRows++;
    }
    colLineRatio[x] = darkRows / activeH;
  }

  const vLines = [];
  for (let x = 1; x < sampleW - 1; x++) {
    // Only true continuous solid vertical borders (>78% dark rows), never QR codes (~45-55%)!
    if (colLineRatio[x] > 0.78) {
      if (vLines.length === 0 || x - vLines[vLines.length - 1].end > 4) {
        vLines.push({ start: x, end: x, peak: colLineRatio[x], center: x });
      } else {
        const last = vLines[vLines.length - 1];
        last.end = x;
        if (colLineRatio[x] > last.peak) {
          last.peak = colLineRatio[x];
          last.center = x;
        }
      }
    }
  }
  // Filter out wide textured blocks (only keep thin border lines <= 6px wide)
  const thinVLines = vLines.filter((l) => l.end - l.start <= 6);

  // Local Aadhaar Tricolor Orientation Detector (works 100% offline/without Gemini)
  const detectAadhaarOrientation = (bx1, by1, bx2, by2) => {
    if (cardPreset !== 'aadhaar') return 0;
    const bw = bx2 - bx1;
    const bh = by2 - by1;
    if (bh > bw * 1.15) return 90; // Portrait Aadhaar -> rotate 90deg to landscape
    // Check saffron/green tricolor density in top 32% vs bottom 32%
    let topColor = 0, botColor = 0;
    const topEnd = by1 + Math.round(bh * 0.32);
    const botStart = by1 + Math.round(bh * 0.68);
    for (let y = by1; y < by2; y++) {
      for (let x = bx1; x < bx2; x++) {
        const idx = (y * sampleW + x) * 4;
        const r = data[idx], g = data[idx + 1], b = data[idx + 2];
        const isSaffron = r > 175 && g > 95 && g < 185 && b < 135;
        const isGreen = g > r + 15 && g > b + 15 && g > 110;
        if (isSaffron || isGreen) {
          if (y <= topEnd) topColor++;
          else if (y >= botStart) botColor++;
        }
      }
    }
    if (botColor > topColor * 1.6 && botColor > 25) return 180; // Upside down
    return 0;
  };

  if (thinVLines.length >= 2) {
    const spans = [];
    for (let i = 0; i < thinVLines.length - 1; i++) {
      const left = thinVLines[i].center;
      const right = thinVLines[i + 1].center;
      const spanW = right - left;
      if (spanW >= sampleW * 0.30) {
        spans.push({ x1: left, x2: right, w: spanW });
      }
    }

    if (spans.length >= 1) {
      let chosen = spans[0];
      if (spans.length >= 2) {
        chosen = side === 'back' ? spans[spans.length - 1] : spans[0];
      } else {
        chosen = spans.reduce((best, s) => (s.w > best.w ? s : best), spans[0]);
      }

      const rx = Math.max(0, Math.round((chosen.x1 / sampleW) * img.width));
      const ry = Math.max(0, Math.round((minY / sampleH) * img.height));
      const rw = Math.min(img.width - rx, Math.round(((chosen.x2 - chosen.x1) / sampleW) * img.width));
      const rh = Math.min(img.height - ry, Math.round(((maxY - minY) / sampleH) * img.height));

      if (rw > img.width * 0.25 && rh > img.height * 0.35) {
        return {
          x: rx,
          y: ry,
          w: rw,
          h: rh,
          detected: true,
          autoRotate: detectAadhaarOrientation(chosen.x1, minY, chosen.x2, maxY),
        };
      }
    }
  }

  // Handle single solid vertical border (or rightmost solid border before main card)
  if (thinVLines.length >= 1) {
    // Pick the solid vertical line that separates a small sliver (<40%) from the main card
    const leftSplitter = thinVLines.find((l) => l.center > sampleW * 0.04 && l.center < sampleW * 0.42);
    const rightSplitter = thinVLines.find((l) => l.center > sampleW * 0.58 && l.center < sampleW * 0.96);

    let x1 = minX;
    let x2 = maxX;
    if (leftSplitter && (!rightSplitter || side === 'back')) {
      x1 = leftSplitter.center;
    } else if (rightSplitter) {
      x2 = rightSplitter.center;
    }

    if (x2 - x1 > sampleW * 0.42) {
      const rx = Math.max(0, Math.round((x1 / sampleW) * img.width));
      const ry = Math.max(0, Math.round((minY / sampleH) * img.height));
      const rw = Math.min(img.width - rx, Math.round(((x2 - x1) / sampleW) * img.width));
      const rh = Math.min(img.height - ry, Math.round(((maxY - minY) / sampleH) * img.height));
      return {
        x: rx,
        y: ry,
        w: rw,
        h: rh,
        detected: true,
        autoRotate: detectAadhaarOrientation(x1, minY, x2, maxY),
      };
    }
  }

  const boxW = maxX - minX;
  const boxH = maxY - minY;

  if (boxW < sampleW * 0.22 || boxH < sampleH * 0.18) {
    return {
      x: Math.round(img.width * 0.05),
      y: Math.round(img.height * 0.05),
      w: Math.round(img.width * 0.9),
      h: Math.round(img.height * 0.9),
      detected: false,
      autoRotate: img.height > img.width * 1.15 && cardPreset !== 'custom' ? 90 : 0,
    };
  }

  const padX = Math.round(boxW * 0.01);
  const padY = Math.round(boxH * 0.01);

  const rx = Math.max(0, Math.round(((minX - padX) / sampleW) * img.width));
  const ry = Math.max(0, Math.round(((minY - padY) / sampleH) * img.height));
  const rw = Math.min(img.width - rx, Math.round(((boxW + padX * 2) / sampleW) * img.width));
  const rh = Math.min(img.height - ry, Math.round(((boxH + padY * 2) / sampleH) * img.height));

  // Estimate 4 extreme corners [TL, TR, BR, BL] inside [minX..maxX, minY..maxY]
  // Uses top-5 extreme edge points per corner to ignore single-pixel noise
  let autoQuad = null;
  if (cardPreset !== 'custom' || true) {
    const tlList = [];
    const trList = [];
    const brList = [];
    const blList = [];
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        if (edgeMap[y * sampleW + x] > 55) {
          tlList.push({ x, y, s: x + y });
          trList.push({ x, y, s: x - y });
          brList.push({ x, y, s: x + y });
          blList.push({ x, y, s: x - y });
        }
      }
    }
    if (tlList.length > 40) {
      const avgTopK = (arr, asc, k = 6) => {
        arr.sort((a, b) => (asc ? a.s - b.s : b.s - a.s));
        const slice = arr.slice(0, k);
        const ax = slice.reduce((acc, p) => acc + p.x, 0) / slice.length;
        const ay = slice.reduce((acc, p) => acc + p.y, 0) / slice.length;
        return {
          x: Math.max(0, Math.min(img.width, Math.round((ax / sampleW) * img.width))),
          y: Math.max(0, Math.min(img.height, Math.round((ay / sampleH) * img.height))),
        };
      };
      const tl = avgTopK(tlList, true);
      const tr = avgTopK(trList, false);
      const br = avgTopK(brList, false);
      const bl = avgTopK(blList, true);

      // Add 2.5% outward safety margin so top/bottom text ("भारत सरकार", "MERA AADHAAR") is never clipped
      const marginX = Math.round(((tr.x - tl.x) + (br.x - bl.x)) * 0.012);
      const marginY = Math.round(((bl.y - tl.y) + (br.y - tr.y)) * 0.025);
      tl.x = Math.max(0, tl.x - marginX);
      tl.y = Math.max(0, tl.y - marginY);
      tr.x = Math.min(img.width, tr.x + marginX);
      tr.y = Math.max(0, tr.y - marginY);
      br.x = Math.min(img.width, br.x + marginX);
      br.y = Math.min(img.height, br.y + marginY);
      bl.x = Math.max(0, bl.x - marginX);
      bl.y = Math.min(img.height, bl.y + marginY);

      // Only apply perspective quad if the card is genuinely tilted/skewed AND quad is well-formed
      const tiltTop = Math.abs(tl.y - tr.y);
      const tiltLeft = Math.abs(tl.x - bl.x);
      const topW = tr.x - tl.x;
      const botW = br.x - bl.x;
      const leftH = bl.y - tl.y;
      const rightH = br.y - tr.y;

      if (
        (tiltTop > img.height * 0.012 || tiltLeft > img.width * 0.012) &&
        topW > img.width * 0.25 &&
        botW > img.width * 0.25 &&
        leftH > img.height * 0.15 &&
        rightH > img.height * 0.15
      ) {
        autoQuad = [tl, tr, br, bl];
      }
    }
  }

  return {
    x: rx,
    y: ry,
    w: rw,
    h: rh,
    quad: autoQuad,
    detected: true,
    autoRotate: detectAadhaarOrientation(minX, minY, maxX, maxY),
  };
}

/**
 * Pixel-level Auto-Levels (2%-98% histogram stretch), Auto-Gamma,
 * User Brightness/Contrast mixing, Sharpening, and B&W scan clarity.
 * Works directly on ImageData so it is 100% reliable on iOS, Android, and Desktop.
 */
function applyPixelEnhancements(ctx, width, height, { enhanceScan, bwMode, brightness = 100, contrast = 100 }) {
  const imgData = ctx.getImageData(0, 0, width, height);
  const data = imgData.data;
  const totalPixels = width * height;

  // 1. Build luminance histogram for Auto-Levels
  const hist = new Uint32Array(256);
  let lumSum = 0;
  for (let i = 0; i < data.length; i += 4) {
    const lum = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
    hist[lum]++;
    lumSum += lum;
  }

  let low = 0;
  let high = 255;
  let gamma = 1.0;

  if (enhanceScan) {
    const lowTarget = totalPixels * 0.02;
    const highTarget = totalPixels * 0.98;
    let cum = 0;
    for (let i = 0; i < 256; i++) {
      cum += hist[i];
      if (cum >= lowTarget) {
        low = i;
        break;
      }
    }
    cum = 0;
    for (let i = 0; i < 256; i++) {
      cum += hist[i];
      if (cum >= highTarget) {
        high = i;
        break;
      }
    }
    if (high - low < 30) {
      low = 0;
      high = 255;
    }

    const meanLum = lumSum / totalPixels;
    if (meanLum < 110) gamma = 0.78; // brighten dark/shadowed photo
    else if (meanLum > 190) gamma = 1.18; // recover slightly overexposed photo
  }

  const range = Math.max(1, high - low);
  const brightOffset = ((brightness - 100) / 100) * 85;
  const contrastFactor = contrast / 100;

  // Precompute LUT for speed
  const lut = new Uint8ClampedArray(256);
  for (let v = 0; v < 256; v++) {
    let norm = (v - low) / range;
    norm = Math.max(0, Math.min(1, norm));
    if (gamma !== 1.0) {
      norm = Math.pow(norm, gamma);
    }
    let val = norm * 255;
    // Apply user contrast & brightness mixing
    val = (val - 128) * contrastFactor + 128 + brightOffset;
    lut[v] = Math.max(0, Math.min(255, Math.round(val)));
  }

  for (let i = 0; i < data.length; i += 4) {
    if (bwMode) {
      const lum = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
      const mapped = lut[lum];
      data[i] = mapped;
      data[i + 1] = mapped;
      data[i + 2] = mapped;
    } else {
      data[i] = lut[data[i]];
      data[i + 1] = lut[data[i + 1]];
      data[i + 2] = lut[data[i + 2]];
    }
  }

  // 2. Mild Unsharp Mask for crisp text/QR readability when enhanceScan is enabled
  if (enhanceScan) {
    const copy = new Uint8ClampedArray(data);
    const amount = 0.35;
    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        const idx = (y * width + x) * 4;
        for (let ch = 0; ch < 3; ch++) {
          const center = copy[idx + ch];
          const avg =
            (copy[idx - 4 + ch] +
              copy[idx + 4 + ch] +
              copy[idx - width * 4 + ch] +
              copy[idx + width * 4 + ch]) *
            0.25;
          data[idx + ch] = Math.max(0, Math.min(255, Math.round(center + amount * (center - avg))));
        }
      }
    }
  }

  ctx.putImageData(imgData, 0, 0);
}

/**
 * Solves 3x3 homography mapping dst (u,v) -> src (x,y) using Gaussian elimination.
 */
function computeHomography(dstPts, srcPts) {
  const A = [];
  const b = [];
  for (let i = 0; i < 4; i++) {
    const u = dstPts[i].x, v = dstPts[i].y;
    const x = srcPts[i].x, y = srcPts[i].y;
    A.push([u, v, 1, 0, 0, 0, -x * u, -x * v]);
    b.push(x);
    A.push([0, 0, 0, u, v, 1, -y * u, -y * v]);
    b.push(y);
  }
  const n = 8;
  for (let i = 0; i < n; i++) {
    let maxRow = i;
    for (let k = i + 1; k < n; k++) {
      if (Math.abs(A[k][i]) > Math.abs(A[maxRow][i])) maxRow = k;
    }
    [A[i], A[maxRow]] = [A[maxRow], A[i]];
    [b[i], b[maxRow]] = [b[maxRow], b[i]];
    const pivot = A[i][i] || 1e-10;
    for (let j = i; j < n; j++) A[i][j] /= pivot;
    b[i] /= pivot;
    for (let k = 0; k < n; k++) {
      if (k === i) continue;
      const factor = A[k][i];
      for (let j = i; j < n; j++) A[k][j] -= factor * A[i][j];
      b[k] -= factor * b[i];
    }
  }
  return [b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7], 1];
}

/**
 * Warps a 4-corner perspective quad [TL, TR, BR, BL] into a flat targetW x targetH canvas.
 */
function drawPerspectiveQuad(ctx, img, quad, targetW, targetH) {
  // Downscale huge 12MP mobile photos to max 1400px before getImageData for 10x faster rendering
  const maxDim = 1400;
  const s = Math.min(1, maxDim / Math.max(img.width, img.height));
  const sw = Math.max(1, Math.round(img.width * s));
  const sh = Math.max(1, Math.round(img.height * s));
  const scaledQuad = quad.map((p) => ({ x: p.x * s, y: p.y * s }));

  const srcCanvas = document.createElement('canvas');
  srcCanvas.width = sw;
  srcCanvas.height = sh;
  const srcCtx = srcCanvas.getContext('2d');
  srcCtx.drawImage(img, 0, 0, sw, sh);
  const srcData = srcCtx.getImageData(0, 0, sw, sh).data;

  const dstImg = ctx.createImageData(targetW, targetH);
  const dstData = dstImg.data;

  const dstPts = [
    { x: 0, y: 0 },
    { x: targetW, y: 0 },
    { x: targetW, y: targetH },
    { x: 0, y: targetH },
  ];
  const H = computeHomography(dstPts, scaledQuad);

  for (let v = 0; v < targetH; v++) {
    for (let u = 0; u < targetW; u++) {
      const denom = H[6] * u + H[7] * v + H[8];
      const sx = (H[0] * u + H[1] * v + H[2]) / denom;
      const sy = (H[3] * u + H[4] * v + H[5]) / denom;

      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      const dstIdx = (v * targetW + u) * 4;

      if (x0 >= 0 && x0 < sw - 1 && y0 >= 0 && y0 < sh - 1) {
        const fx = sx - x0;
        const fy = sy - y0;
        const i00 = (y0 * sw + x0) * 4;
        const i10 = i00 + 4;
        const i01 = i00 + sw * 4;
        const i11 = i01 + 4;

        for (let ch = 0; ch < 3; ch++) {
          const top = srcData[i00 + ch] * (1 - fx) + srcData[i10 + ch] * fx;
          const bot = srcData[i01 + ch] * (1 - fx) + srcData[i11 + ch] * fx;
          dstData[dstIdx + ch] = Math.round(top * (1 - fy) + bot * fy);
        }
        dstData[dstIdx + 3] = 255;
      } else {
        dstData[dstIdx] = 255;
        dstData[dstIdx + 1] = 255;
        dstData[dstIdx + 2] = 255;
        dstData[dstIdx + 3] = 255;
      }
    }
  }
  ctx.putImageData(dstImg, 0, 0);
}

/**
 * Renders a cropped/rotated/perspective-warped/enhanced card onto a temporary canvas
 */
function renderProcessedCard(img, options = {}) {
  const {
    crop = { x: 0, y: 0, w: img.width, h: img.height },
    quad = null,
    rotate = 0,
    flipH = false,
    brightness = 100,
    contrast = 100,
    enhanceScan = true,
    bwMode = false,
    preserveAspect = false,
    maxOutW = CARD_WIDTH_PX,
    maxOutH = CARD_HEIGHT_PX,
  } = options;

  let outW = CARD_WIDTH_PX;
  let outH = CARD_HEIGHT_PX;

  if (preserveAspect) {
    let srcW = crop.w || img.width;
    let srcH = crop.h || img.height;
    if (Array.isArray(quad) && quad.length === 4) {
      const wTop = Math.hypot(quad[1].x - quad[0].x, quad[1].y - quad[0].y);
      const wBot = Math.hypot(quad[2].x - quad[3].x, quad[2].y - quad[3].y);
      const hLeft = Math.hypot(quad[3].x - quad[0].x, quad[3].y - quad[0].y);
      const hRight = Math.hypot(quad[2].x - quad[1].x, quad[2].y - quad[1].y);
      srcW = Math.max(20, (wTop + wBot) / 2);
      srcH = Math.max(20, (hLeft + hRight) / 2);
    }
    const isRotated90 = rotate % 180 !== 0;
    const effW = isRotated90 ? srcH : srcW;
    const effH = isRotated90 ? srcW : srcH;
    const scale = Math.min(maxOutW / effW, maxOutH / effH);
    outW = Math.max(40, Math.round(effW * scale));
    outH = Math.max(40, Math.round(effH * scale));
  }

  const c = document.createElement('canvas');
  c.width = outW;
  c.height = outH;
  const ctx = c.getContext('2d');

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, c.width, c.height);

  if (Array.isArray(quad) && quad.length === 4) {
    const isRotated90 = rotate % 180 !== 0;
    const flatW = isRotated90 ? outH : outW;
    const flatH = isRotated90 ? outW : outH;
    const flat = document.createElement('canvas');
    flat.width = flatW;
    flat.height = flatH;
    drawPerspectiveQuad(flat.getContext('2d'), img, quad, flatW, flatH);

    ctx.save();
    ctx.translate(c.width / 2, c.height / 2);
    ctx.rotate((rotate * Math.PI) / 180);
    if (flipH) ctx.scale(-1, 1);
    ctx.drawImage(flat, -flatW / 2, -flatH / 2, flatW, flatH);
    ctx.restore();
  } else {
    const isRotated90 = rotate % 180 !== 0;
    const targetW = isRotated90 ? outH : outW;
    const targetH = isRotated90 ? outW : outH;

    ctx.save();
    ctx.translate(c.width / 2, c.height / 2);
    ctx.rotate((rotate * Math.PI) / 180);
    if (flipH) ctx.scale(-1, 1);

    ctx.drawImage(
      img,
      crop.x,
      crop.y,
      crop.w,
      crop.h,
      -targetW / 2,
      -targetH / 2,
      targetW,
      targetH
    );
    ctx.restore();
  }

  applyPixelEnhancements(ctx, c.width, c.height, {
    enhanceScan,
    bwMode,
    brightness,
    contrast,
  });

  return c;
}

/**
 * Composes an A4 sheet with exact Aadhaar-sized cards (or Passport Photo Grid)
 * Returns { dataUrl, blob }
 */
export async function composeA4Sheet({
  printType = 'id_card',
  cardPreset = 'aadhaar',
  frontImg,
  backImg,
  frontOpts = {},
  backOpts = {},
  layout = 'side_by_side',
  showCutMarks = true,
  bwMode = false,
  enhanceScan = true,
  cardLabel = 'AADHAAR / ID CARD (85.6mm × 54mm)',
}) {
  const canvas = document.createElement('canvas');
  canvas.width = A4_WIDTH_PX;
  canvas.height = A4_HEIGHT_PX;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, A4_WIDTH_PX, A4_HEIGHT_PX);

  if (printType === 'photo_grid' && frontImg) {
    // Render 1 enhanced passport photo first, then tile 8x (35mm x 45mm)
    const pCanvas = document.createElement('canvas');
    pCanvas.width = PASSPORT_W_PX;
    pCanvas.height = PASSPORT_H_PX;
    const pCtx = pCanvas.getContext('2d');
    const crop = frontOpts.crop || { x: 0, y: 0, w: frontImg.width, h: frontImg.height };
    pCtx.drawImage(frontImg, crop.x, crop.y, crop.w, crop.h, 0, 0, PASSPORT_W_PX, PASSPORT_H_PX);
    applyPixelEnhancements(pCtx, PASSPORT_W_PX, PASSPORT_H_PX, {
      enhanceScan,
      bwMode,
      brightness: frontOpts.brightness ?? 100,
      contrast: frontOpts.contrast ?? 100,
    });

    const cols = 4;
    const rows = 2;
    const gapX = 36;
    const gapY = 44;
    const totalW = cols * PASSPORT_W_PX + (cols - 1) * gapX;
    const startX = Math.round((A4_WIDTH_PX - totalW) / 2);
    const startY = 120;

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const px = startX + c * (PASSPORT_W_PX + gapX);
        const py = startY + r * (PASSPORT_H_PX + gapY);
        ctx.drawImage(pCanvas, px, py);
        if (showCutMarks) {
          ctx.strokeStyle = '#94a3b8';
          ctx.lineWidth = 1.5;
          ctx.strokeRect(px, py, PASSPORT_W_PX, PASSPORT_H_PX);
        }
      }
    }
  } else {
    const drawCardWithMarks = (cardCanvas, x, y) => {
      ctx.drawImage(cardCanvas, x, y);
      if (showCutMarks) {
        ctx.save();
        ctx.strokeStyle = '#94a3b8';
        ctx.setLineDash([8, 6]);
        ctx.lineWidth = 1.5;
        ctx.strokeRect(x - 2, y - 2, cardCanvas.width + 4, cardCanvas.height + 4);
        ctx.restore();
      }
    };

    const isCustom = cardPreset === 'custom';
    if (isCustom) {
      // Custom Document / Marksheet / Passbook: preserve natural aspect ratio & fill A4 nicely
      const hasBoth = Boolean(frontImg && backImg);
      const maxW = hasBoth && layout === 'side_by_side' ? Math.round((A4_WIDTH_PX - 150) / 2) : A4_WIDTH_PX - 100;
      const maxH = hasBoth && layout !== 'side_by_side' ? Math.round((A4_HEIGHT_PX - 220) / 2) : A4_HEIGHT_PX - 160;

      if (hasBoth && layout === 'side_by_side') {
        const frontC = renderProcessedCard(frontImg, { ...frontOpts, bwMode, enhanceScan, preserveAspect: true, maxOutW: maxW, maxOutH: maxH });
        const backC = renderProcessedCard(backImg, { ...backOpts, bwMode, enhanceScan, preserveAspect: true, maxOutW: maxW, maxOutH: maxH });
        const gap = 40;
        const startX = Math.round((A4_WIDTH_PX - (frontC.width + backC.width + gap)) / 2);
        drawCardWithMarks(frontC, startX, 80);
        drawCardWithMarks(backC, startX + frontC.width + gap, 80);
      } else {
        let curY = 80;
        if (frontImg) {
          const frontC = renderProcessedCard(frontImg, { ...frontOpts, bwMode, enhanceScan, preserveAspect: true, maxOutW: maxW, maxOutH: maxH });
          const x = Math.round((A4_WIDTH_PX - frontC.width) / 2);
          drawCardWithMarks(frontC, x, curY);
          curY += frontC.height + 50;
        }
        if (backImg) {
          const backC = renderProcessedCard(backImg, { ...backOpts, bwMode, enhanceScan, preserveAspect: true, maxOutW: maxW, maxOutH: maxH });
          const x = Math.round((A4_WIDTH_PX - backC.width) / 2);
          drawCardWithMarks(backC, x, curY);
        }
      }
    } else if (layout === 'side_by_side' && frontImg && backImg) {
      const gap = 48;
      const startX = Math.round((A4_WIDTH_PX - (CARD_WIDTH_PX * 2 + gap)) / 2);
      const y = 140;
      const frontC = renderProcessedCard(frontImg, { ...frontOpts, bwMode, enhanceScan });
      const backC = renderProcessedCard(backImg, { ...backOpts, bwMode, enhanceScan });
      drawCardWithMarks(frontC, startX, y);
      drawCardWithMarks(backC, startX + CARD_WIDTH_PX + gap, y);
    } else {
      const x = Math.round((A4_WIDTH_PX - CARD_WIDTH_PX) / 2);
      const topY = 140;
      if (frontImg) {
        const frontC = renderProcessedCard(frontImg, { ...frontOpts, bwMode, enhanceScan });
        drawCardWithMarks(frontC, x, topY);
      }
      if (backImg) {
        const backC = renderProcessedCard(backImg, { ...backOpts, bwMode, enhanceScan });
        drawCardWithMarks(backC, x, topY + CARD_HEIGHT_PX + 64);
      }
    }

    ctx.fillStyle = '#cbd5e1';
    ctx.font = '16px sans-serif';
    ctx.fillText(`QR Se Print • ${cardLabel}`, 40, A4_HEIGHT_PX - 30);
  }

  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92));
  const dataUrl = blob ? URL.createObjectURL(blob) : canvas.toDataURL('image/jpeg', 0.90);
  return { dataUrl, blob };
}
