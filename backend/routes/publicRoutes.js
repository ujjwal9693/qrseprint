const express = require('express');
const fs = require('fs');
const path = require('path');
const QRCode = require('qrcode');
const { PDFDocument } = require('pdf-lib');
const ShopSettings = require('../models/ShopSettings');
const PrintJob = require('../models/PrintJob');
const Coupon = require('../models/Coupon');
const { upload } = require('../middleware/upload');
const { uploadToStorage, getSignedFileUrl } = require('../utils/cloudinaryStorage');
const { uploadDir } = require('../middleware/upload');
const { sendNewOrderTelegram } = require('../utils/telegramNotifier');
const { fetchRecentFamPayPayments } = require('../utils/fampayVerifier');

const router = express.Router();

function sanitizePublicSettings(doc, pendingCount = 0, activeCoupons = []) {
  return {
    shopCode: doc.shopCode,
    shopName: doc.shopName,
    proprietorName: doc.proprietorName,
    tagline: doc.tagline,
    address: doc.address,
    phone: doc.phone,
    email: doc.email,
    whatsappNumber: doc.whatsappNumber,
    gstNumber: doc.gstNumber,
    socialLinks: doc.socialLinks,
    footerCredit: doc.footerCredit,
    adsense: doc.adsense,
    announcement: doc.announcement,
    isOpen: doc.isOpen,
    openHours: doc.openHours,
    closedMessage: doc.closedMessage,
    theme: doc.theme,
    pricing: doc.pricing,
    features: doc.features,
    activeCoupons,
    queueStats: {
      pendingCount,
      estimatedWaitMinutes: Math.max(1, pendingCount * 2),
    },
    paymentGateway: {
      cashEnabled: doc.paymentGateway?.cashEnabled ?? true,
      onlineEnabled: doc.paymentGateway?.onlineEnabled ?? false,
      provider: doc.paymentGateway?.provider || 'fampay',
      upiId: doc.paymentGateway?.upiId || '',
      merchantName:
        doc.paymentGateway?.merchantName && doc.paymentGateway.merchantName !== 'QR Se Print'
          ? doc.paymentGateway.merchantName
          : doc.shopName,
      onlineComingSoonMessage: doc.paymentGateway?.onlineComingSoonMessage,
    },
  };
}

async function generateTokenNumber() {
  const count = await PrintJob.countDocuments();
  const num = 101 + count;
  return `QR-${num}`;
}

function getSelectedPageIndices(rangeStr, totalPages = 1) {
  const maxP = Math.max(1, Number(totalPages) || 1);
  const raw = String(rangeStr || 'all').trim().toLowerCase();
  if (!raw || raw === 'all') {
    return Array.from({ length: maxP }, (_, i) => i);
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
        for (let p = start; p <= end; p++) pages.add(p - 1);
      }
    } else {
      const p = parseInt(token, 10);
      if (!Number.isNaN(p) && p >= 1 && p <= maxP) pages.add(p - 1);
    }
  }
  if (pages.size === 0) return Array.from({ length: maxP }, (_, i) => i);
  return Array.from(pages).sort((a, b) => a - b);
}

function countPagesFromRange(rangeStr, totalPages = 1) {
  return getSelectedPageIndices(rangeStr, totalPages).length;
}

async function trimPdfFileToRange(filePath, rangeStr) {
  try {
    const rawBytes = fs.readFileSync(filePath);
    const srcDoc = await PDFDocument.load(rawBytes);
    const total = srcDoc.getPageCount();
    const indices = getSelectedPageIndices(rangeStr, total);
    if (indices.length === total) return total;

    const outDoc = await PDFDocument.create();
    const copied = await outDoc.copyPages(srcDoc, indices);
    copied.forEach((p) => outDoc.addPage(p));
    const trimmedBytes = await outDoc.save();
    fs.writeFileSync(filePath, Buffer.from(trimmedBytes));
    return indices.length;
  } catch (err) {
    console.warn('PDF trim skipped:', err.message);
    return null;
  }
}

function calculateJobPrice({ settings, printType, colorMode, pageCount, copies, addOns }) {
  const p = settings.pricing;
  let basePerCopy = 0;

  if (printType === 'id_card') {
    const sheetFee = colorMode === 'color' ? p.idCardSheetColor : p.idCardSheetBw;
    basePerCopy = sheetFee * Math.max(1, pageCount);
  } else {
    const perPage = colorMode === 'color' ? p.colorPerPage : p.bwPerPage;
    basePerCopy = perPage * Math.max(1, pageCount);
  }

  let subtotal = basePerCopy * Math.max(1, copies);

  if (addOns?.lamination && settings.features?.enableLamination) {
    subtotal += p.laminationFee * Math.max(1, copies);
  }
  if (addOns?.binding && settings.features?.enableBinding) {
    subtotal += p.spiralBindingFee;
  }
  if (addOns?.urgent && settings.features?.enableUrgentQueue) {
    subtotal += p.urgentPriorityFee;
  }

  return Math.round(subtotal);
}

// Get public shop configuration & pricing
router.get(['/shop', '/shop/:shopCode'], async (req, res) => {
  try {
    const query = req.params.shopCode ? { shopCode: req.params.shopCode } : {};
    const settings = await ShopSettings.findOne(query);
    if (!settings) {
      return res.status(404).json({ error: 'Shop not found' });
    }
    const [pendingCount, activeCoupons] = await Promise.all([
      PrintJob.countDocuments({ status: 'pending' }),
      Coupon.find({ active: true }, 'code discountPercent maxDiscount minOrderAmount').lean(),
    ]);
    res.json(sanitizePublicSettings(settings, pendingCount, activeCoupons));
  } catch (err) {
    res.status(500).json({ error: 'Failed to load shop settings' });
  }
});

// Generate QR code image for the shop URL
router.get(['/qr', '/qr/:shopCode'], async (req, res) => {
  try {
    const settings = await ShopSettings.findOne(
      req.params.shopCode ? { shopCode: req.params.shopCode } : {}
    );
    const code = settings?.shopCode || 'QRPRINT01';
    const frontendBase = req.query.baseUrl || process.env.FRONTEND_URL || 'http://localhost:5173';
    const targetUrl = `${frontendBase.replace(/\/$/, '')}/s/${code}`;
    const qrDataUrl = await QRCode.toDataURL(targetUrl, {
      width: 400,
      margin: 2,
      color: { dark: '#1e1b4b', light: '#ffffff' },
    });
    res.json({ shopCode: code, targetUrl, qrDataUrl });
  } catch (err) {
    res.status(500).json({ error: 'Failed to generate QR code' });
  }
});

// Validate coupon code
router.post('/coupons/validate', async (req, res) => {
  try {
    const { code, orderAmount } = req.body;
    if (!code) return res.status(400).json({ error: 'Coupon code is required' });

    const coupon = await Coupon.findOne({ code: code.toUpperCase().trim(), active: true });
    if (!coupon) {
      return res.status(404).json({ error: 'Invalid or expired coupon code' });
    }
    if (orderAmount < coupon.minOrderAmount) {
      return res
        .status(400)
        .json({ error: `Minimum order amount ₹${coupon.minOrderAmount} required for this coupon` });
    }

    const rawDiscount = Math.round((orderAmount * coupon.discountPercent) / 100);
    const discountAmount = Math.min(rawDiscount, coupon.maxDiscount);
    res.json({
      code: coupon.code,
      discountPercent: coupon.discountPercent,
      discountAmount,
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to validate coupon' });
  }
});

// Create a new print job
router.post(
  '/jobs',
  upload.fields([
    { name: 'files', maxCount: 12 },
    { name: 'composedA4', maxCount: 10 },
  ]),
  async (req, res) => {
    try {
      const settings = await ShopSettings.findOne(
        req.body.shopCode ? { shopCode: req.body.shopCode } : {}
      );
      if (!settings) {
        return res.status(404).json({ error: 'Shop not found' });
      }
      if (!settings.isOpen) {
        return res.status(403).json({ error: settings.closedMessage || 'Shop is currently closed' });
      }

      const printType = req.body.printType || 'pdf';
      const pageRange = req.body.pageRange || 'all';
      let trimmedPdfPageCount = null;

      const uploadedFiles = [];
      const rawFiles = req.files?.files || [];
      for (let idx = 0; idx < rawFiles.length; idx++) {
        const f = rawFiles[idx];
        // Trim PDF physically to user's selected pageRange so ONLY selected pages print!
        if (printType === 'pdf' && f.mimetype === 'application/pdf') {
          trimmedPdfPageCount = await trimPdfFileToRange(f.path, pageRange);
        }
        const stored = await uploadToStorage(f);
        uploadedFiles.push({
          originalName: f.originalname,
          filename: f.filename,
          mimeType: f.mimetype,
          size: fs.existsSync(f.path) ? fs.statSync(f.path).size : f.size,
          url: stored.url,
          publicId: stored.publicId,
          storage: stored.storage,
          role:
            printType === 'id_card'
              ? idx % 2 === 0
                ? 'front'
                : 'back'
              : 'document',
        });
      }

      let composedA4Url = '';
      const composedList = req.files?.composedA4 || [];
      for (let cIdx = 0; cIdx < composedList.length; cIdx++) {
        const cFile = composedList[cIdx];
        const storedA4 = await uploadToStorage(cFile);
        if (cIdx === 0) composedA4Url = storedA4.url;
        uploadedFiles.push({
          originalName: cFile.originalname,
          filename: cFile.filename,
          mimeType: cFile.mimetype,
          size: cFile.size,
          url: storedA4.url,
          publicId: storedA4.publicId,
          storage: storedA4.storage,
          role: 'a4_composed',
        });
      }

      if (uploadedFiles.length === 0) {
        return res.status(400).json({ error: 'Please upload at least one file to print' });
      }

      const colorMode = req.body.colorMode === 'color' ? 'color' : 'bw';
      const copies = Math.max(1, parseInt(req.body.copies || '1', 10));
      const totalPdfPages = Math.max(1, parseInt(req.body.pageCount || '1', 10));
      const cardSheetsCount = Math.max(1, composedList.length || parseInt(req.body.sheetCount || '1', 10));
      const pageCount =
        printType === 'pdf'
          ? trimmedPdfPageCount || countPagesFromRange(pageRange, totalPdfPages)
          : cardSheetsCount;
      const addOns = {
        lamination: req.body.lamination === 'true',
        binding: req.body.binding === 'true',
        urgent: req.body.urgent === 'true',
      };

      const subtotal = calculateJobPrice({
        settings,
        printType,
        colorMode,
        pageCount,
        copies,
        addOns,
      });

      let discountAmount = 0;
      let appliedCoupon = '';
      if (req.body.couponCode && settings.features?.allowCoupons) {
        const coupon = await Coupon.findOne({
          code: req.body.couponCode.toUpperCase().trim(),
          active: true,
        });
        if (coupon && subtotal >= coupon.minOrderAmount) {
          discountAmount = Math.min(
            Math.round((subtotal * coupon.discountPercent) / 100),
            coupon.maxDiscount
          );
          appliedCoupon = coupon.code;
          coupon.usageCount += 1;
          await coupon.save();
        }
      }

      let bulkDiscountAmount = 0;
      const totalPages = pageCount * copies;
      if (
        settings.pricing?.bulkDiscountMinPages > 0 &&
        settings.pricing?.bulkDiscountPercent > 0 &&
        totalPages >= settings.pricing.bulkDiscountMinPages
      ) {
        bulkDiscountAmount = Math.round((subtotal * settings.pricing.bulkDiscountPercent) / 100);
      }

      const totalAmount = Math.max(0, subtotal - discountAmount - bulkDiscountAmount);
      const tokenNumber = await generateTokenNumber();

      // Temporary Cash only if onlineEnabled is false
      const requestedPay = req.body.paymentMethod === 'online' ? 'online' : 'cash';
      const paymentMethod = settings.paymentGateway?.onlineEnabled ? requestedPay : 'cash';
      const paymentRef =
        paymentMethod === 'online'
          ? `${tokenNumber}-${Math.floor(1000 + Math.random() * 9000)}`
          : '';

      const job = await PrintJob.create({
        tokenNumber,
        shopCode: settings.shopCode,
        customerName: req.body.customerName || 'Walk-in Customer',
        customerPhone: req.body.customerPhone || '',
        notes: req.body.notes || '',
        printType,
        cardPreset: req.body.cardPreset || 'none',
        colorMode,
        copies,
        pageCount,
        pageRange,
        duplex: req.body.duplex === 'true',
        addOns,
        couponCode: appliedCoupon,
        discountAmount,
        bulkDiscountAmount,
        totalAmount,
        paymentMethod,
        paymentStatus: 'pending',
        paymentRef,
        status: 'pending',
        files: uploadedFiles,
        composedA4Url,
      });

      // Notify Admin Dashboard in real-time
      const io = req.app.get('io');
      if (io) {
        io.to('admin_room').emit('new_print_job', job);
      }

      // Send formatted Telegram Bot alert (non-blocking)
      sendNewOrderTelegram({ settings, job });

      res.status(201).json(job);
    } catch (err) {
      console.error('Create job error:', err);
      res.status(500).json({ error: err.message || 'Failed to submit print job' });
    }
  }
);

// Track job status by tokenNumber (with live queue position)
router.get('/jobs/:tokenNumber', async (req, res) => {
  try {
    const job = await PrintJob.findOne({
      tokenNumber: req.params.tokenNumber.toUpperCase().trim(),
    }).lean();
    if (!job) {
      return res.status(404).json({ error: 'Print token not found' });
    }
    let queuePosition = 0;
    if (job.status === 'pending') {
      queuePosition = await PrintJob.countDocuments({
        status: 'pending',
        createdAt: { $lte: job.createdAt },
      });
    }
    res.json({ ...job, queuePosition });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch print job status' });
  }
});

// Submit customer rating & feedback
router.post('/jobs/:tokenNumber/feedback', async (req, res) => {
  try {
    const { rating, feedbackText } = req.body;
    const job = await PrintJob.findOne({
      tokenNumber: req.params.tokenNumber.toUpperCase().trim(),
    });
    if (!job) return res.status(404).json({ error: 'Print token not found' });
    job.rating = Math.min(5, Math.max(1, Number(rating) || 5));
    job.feedbackText = feedbackText || '';
    await job.save();
    res.json(job);
  } catch (err) {
    res.status(500).json({ error: 'Failed to save feedback' });
  }
});

const refCache = {};
function getReferenceImageBase64(filename) {
  if (refCache[filename] !== undefined) return refCache[filename];
  try {
    const refPath = path.join(__dirname, '..', 'assets', filename);
    if (fs.existsSync(refPath)) {
      refCache[filename] = fs.readFileSync(refPath).toString('base64');
      return refCache[filename];
    }
  } catch (_) {}
  refCache[filename] = '';
  return '';
}

let geminiCooldownUntil = 0;

// Optional Gemini Vision AI Auto-Crop & Reference-Matched Analyzer
// Automatically falls back to local browser CV engine if API key is missing, times out, or hits rate limit (429).
router.post('/ai-analyze-card', async (req, res) => {
  try {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey || apiKey.includes('your_') || Date.now() < geminiCooldownUntil) {
      return res.json({ aiAvailable: false, fallback: 'local' });
    }
    const { imageBase64, mimeType = 'image/jpeg', side = 'front', cardPreset = 'aadhaar' } = req.body;
    if (!imageBase64) {
      return res.status(400).json({ error: 'imageBase64 is required' });
    }

    const refFile =
      cardPreset === 'aadhaar' && side === 'back'
        ? 'reference-aadhaar-back.jpg'
        : 'reference-cards.jpg';
    const refBase64 = cardPreset !== 'custom' ? getReferenceImageBase64(refFile) : '';
    const targetDesc =
      cardPreset === 'pan'
        ? 'PAN Card (sky-blue card with Income Tax Dept / Govt of India, photo, and QR code)'
        : side === 'back'
        ? 'Aadhaar Card BACK side (matching Image 1: Unique Identification Authority of India, address, large square QR code, 12-digit number, VID, and 1947/uidai footer)'
        : 'Aadhaar Card FRONT side (Government of India tricolor, photo, 12-digit number, Mera Aadhaar Meri Pehchan)';

    const prompt = refBase64
      ? `Image 1 is the exact reference template for ${targetDesc}.
Image 2 is the customer's uploaded photo (it may be tilted, rotated 90/180/270 degrees, or contain dashed scissor cut-lines / leftover fragments from another card).
Match and locate ONLY the ${targetDesc} in Image 2 so it matches Image 1's exact framing.
Strictly EXCLUDE dashed scissor cut-lines, outer margins, table background, or leftover slivers of any other card.
Return ONLY valid JSON with keys: box ([ymin, xmin, ymax, xmax] normalized 0-1000 in Image 2), rotate (0, 90, 180, or 270 degrees clockwise needed to make the card upright), brightness (85-125, 100=normal), contrast (90-135, 100=normal).`
      : `Locate ONLY the main ${cardPreset} (${side} side) card/document in this image, excluding background and cut-lines.
Return ONLY valid JSON with keys: box ([ymin, xmin, ymax, xmax] normalized 0-1000), rotate (0, 90, 180, or 270), brightness (85-125, 100=normal), contrast (90-135, 100=normal).`;

    const parts = [{ text: prompt }];
    if (refBase64) {
      parts.push({ inlineData: { mimeType: 'image/jpeg', data: refBase64 } });
    }
    parts.push({ inlineData: { mimeType, data: imageBase64 } });

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4500);

    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${apiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          contents: [{ parts }],
          generationConfig: { responseMimeType: 'application/json' },
        }),
      }
    );
    clearTimeout(timeout);

    if (response.status === 429 || response.status === 403) {
      // Rate-limit / quota hit: pause Gemini calls for 10 mins and use instant local CV
      geminiCooldownUntil = Date.now() + 10 * 60 * 1000;
      return res.json({ aiAvailable: false, fallback: 'local' });
    }

    if (!response.ok) {
      return res.json({ aiAvailable: false });
    }

    const data = await response.json();
    const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
    const parsed = JSON.parse(rawText);
    res.json({ aiAvailable: true, ...parsed });
  } catch (err) {
    res.json({ aiAvailable: false });
  }
});

// Secure file proxy (solves Cloudinary 401 PDF ACL errors & works for both local + cloud)
router.get('/jobs/:jobId/file/:fileIdx', async (req, res) => {
  try {
    const job = await PrintJob.findById(req.params.jobId).lean();
    if (!job) return res.status(404).json({ error: 'Job not found' });
    const idx = parseInt(req.params.fileIdx, 10) || 0;
    const fileDoc = job.files?.[idx];
    if (!fileDoc) return res.status(404).json({ error: 'File not found' });

    if (fileDoc.storage === 'cloudinary' && fileDoc.publicId) {
      // Try public URL first, then signed Cloudinary download URL
      const candidates = [fileDoc.url, getSignedFileUrl(fileDoc)].filter(Boolean);
      for (const target of candidates) {
        const resp = await fetch(target);
        if (resp.ok) {
          const buf = Buffer.from(await resp.arrayBuffer());
          res.setHeader('Content-Type', fileDoc.mimeType || 'application/octet-stream');
          res.setHeader('Content-Disposition', `inline; filename="${fileDoc.originalName || 'file'}"`);
          return res.send(buf);
        }
      }
      return res.status(502).json({ error: 'Unable to fetch file from Cloudinary' });
    }

    if (fileDoc.filename) {
      const localPath = path.join(uploadDir, fileDoc.filename);
      if (fs.existsSync(localPath)) {
        return res.sendFile(localPath);
      }
    }
    return res.status(404).json({ error: 'File expired or removed' });
  } catch (err) {
    res.status(500).json({ error: 'Failed to stream file' });
  }
});

// Verify FamPay / FamX Payment by checking linked Gmail IMAP for no-reply@famapp.in
router.post('/jobs/:tokenNumber/verify-fampay', async (req, res) => {
  try {
    const job = await PrintJob.findOne({
      tokenNumber: req.params.tokenNumber.toUpperCase().trim(),
    });
    if (!job) return res.status(404).json({ error: 'Order token not found' });
    if (job.paymentStatus === 'paid') {
      return res.json({ ok: true, paid: true, job });
    }

    const settings = await ShopSettings.findOne({ shopCode: job.shopCode });
    const email = (settings?.paymentGateway?.fampayEmail || '').trim();
    const appPassword = (settings?.paymentGateway?.fampayAppPassword || '').trim();
    if (!email || !appPassword) {
      return res.status(400).json({
        ok: false,
        paid: false,
        message: 'FamPay Gmail auto-verification is not configured in Admin Panel yet.',
      });
    }

    const sinceDate = new Date(new Date(job.createdAt).getTime() - 10 * 60 * 1000);
    const recentPayments = await fetchRecentFamPayPayments({ email, appPassword, sinceDate });

    // Exclude any Transaction ID / UTR already claimed by another paid order
    const usedJobs = await PrintJob.find(
      {
        paymentStatus: 'paid',
        $or: [{ matchedTransactionId: { $ne: '' } }, { matchedUtr: { $ne: '' } }],
      },
      'matchedTransactionId matchedUtr'
    ).lean();

    const usedTxSet = new Set();
    const usedUtrSet = new Set();
    for (const uj of usedJobs) {
      if (uj.matchedTransactionId) usedTxSet.add(uj.matchedTransactionId.toUpperCase());
      if (uj.matchedUtr) usedUtrSet.add(uj.matchedUtr.toUpperCase());
    }

    const unusedAmountMatches = recentPayments.filter((p) => {
      if (p.transactionId && usedTxSet.has(p.transactionId)) return false;
      if (p.utr && usedUtrSet.has(p.utr)) return false;
      if (p.date && p.date < sinceDate) return false;
      return Math.abs(p.amount - job.totalAmount) <= 0.5;
    });

    const refInput = String(req.body.transactionRef || '').toUpperCase().trim();
    let matched = null;

    if (refInput) {
      matched = unusedAmountMatches.find(
        (p) =>
          p.utr === refInput ||
          p.transactionId === refInput ||
          (refInput.length >= 4 && (p.utr.endsWith(refInput) || p.transactionId.endsWith(refInput)))
      );
      if (!matched) {
        return res.json({
          ok: false,
          paid: false,
          requiresTransactionId: unusedAmountMatches.length > 1,
          message:
            'No matching unused FamPay receipt found for that Transaction ID / UTR yet. Please wait 5-10 seconds and retry.',
        });
      }
    } else {
      if (unusedAmountMatches.length === 0) {
        return res.json({
          ok: false,
          paid: false,
          message: 'Payment email not received yet. Please wait 5-10 seconds after paying and click Verify again.',
        });
      }
      if (unusedAmountMatches.length > 1) {
        return res.json({
          ok: false,
          paid: false,
          requiresTransactionId: true,
          message: `Multiple ₹${job.totalAmount} payments received! Please enter your FamPay Transaction ID (FMPIB...) or UTR to confirm your payment.`,
        });
      }
      matched = unusedAmountMatches[0];
    }

    job.paymentStatus = 'paid';
    job.matchedTransactionId = matched.transactionId || '';
    job.matchedUtr = matched.utr || '';
    job.paidAt = new Date();
    await job.save();

    const io = req.app.get('io');
    if (io) {
      io.emit(`job_update_${job.tokenNumber}`, job);
      io.to('admin_room').emit('payment_verified', job);
    }

    return res.json({ ok: true, paid: true, job });
  } catch (err) {
    console.error('FamPay verify error:', err.message);
    return res.status(500).json({
      ok: false,
      paid: false,
      message: 'Gmail verification failed. Please check FamPay IMAP settings or pay at counter.',
    });
  }
});

// Telegram Bot Webhook for 1-Tap Approve & Reject from Mobile Telegram
router.post('/telegram/webhook', async (req, res) => {
  try {
    const cb = req.body?.callback_query;
    if (!cb || !cb.data) return res.json({ ok: true });

    const [action, jobId] = cb.data.split(':');
    if (action === 'noop' || !jobId) {
      return res.json({ ok: true });
    }
    const settings = await ShopSettings.findOne();
    const botToken = (settings?.telegram?.botToken || process.env.TELEGRAM_BOT_TOKEN || '').trim();
    const job = await PrintJob.findById(jobId);

    if (!job) {
      if (botToken) {
        await fetch(`https://api.telegram.org/bot${botToken}/answerCallbackQuery`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ callback_query_id: cb.id, text: 'Order not found' }),
        }).catch(() => {});
      }
      return res.json({ ok: true });
    }

    if ((action === 'approve' || action === 'reject') && job.status !== 'pending') {
      const alreadyText = `Already ${job.status.toUpperCase()}${job.printerUsed ? ` (${job.printerUsed})` : ''}`;
      if (botToken) {
        await fetch(`https://api.telegram.org/bot${botToken}/answerCallbackQuery`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ callback_query_id: cb.id, text: alreadyText }),
        }).catch(() => {});
        if (cb.message?.chat?.id && cb.message?.message_id) {
          await fetch(`https://api.telegram.org/bot${botToken}/editMessageReplyMarkup`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              chat_id: cb.message.chat.id,
              message_id: cb.message.message_id,
              reply_markup: { inline_keyboard: [[{ text: `ℹ️ ${alreadyText}`, callback_data: 'noop' }]] },
            }),
          }).catch(() => {});
        }
      }
      return res.json({ ok: true });
    }

    const io = req.app.get('io');
    let statusReply = '';

    if (action === 'approve') {
      const p = settings?.printer;
      const printerUsed =
        job.colorMode === 'color'
          ? p?.colorPrinter || p?.selectedPrinter || 'Default System Printer'
          : p?.bwPrinter || p?.selectedPrinter || 'Default System Printer';

      job.status = 'approved';
      job.approvedAt = new Date();
      job.printerUsed = printerUsed;
      await job.save();

      if (io) {
        io.emit(`job_update_${job.tokenNumber}`, job);
        io.to('admin_room').emit('job_updated', job);
        const composedIdx = job.files.findIndex((f) => f.role === 'a4_composed');
        const primaryIdx = composedIdx >= 0 ? composedIdx : 0;
        io.to('print_bridge_room').emit('print_bridge_dispatch', {
          jobId: job._id,
          tokenNumber: job.tokenNumber,
          printerName: job.printerUsed,
          copies: job.copies,
          colorMode: job.colorMode,
          proxyPath: `/api/public/jobs/${job._id}/file/${primaryIdx}`,
          composedA4Url: job.composedA4Url,
          files: job.files,
        });
      }
      statusReply = `✅ Approved ${job.tokenNumber} & sent to ${printerUsed}`;
    } else if (action === 'reject') {
      job.status = 'rejected';
      job.rejectionReason = 'Rejected via Mobile Telegram';
      await job.save();
      if (io) {
        io.emit(`job_update_${job.tokenNumber}`, job);
        io.to('admin_room').emit('job_updated', job);
      }
      statusReply = `❌ Rejected ${job.tokenNumber}`;
    }

    if (botToken && statusReply) {
      await fetch(`https://api.telegram.org/bot${botToken}/answerCallbackQuery`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ callback_query_id: cb.id, text: statusReply }),
      }).catch(() => {});

      if (cb.message?.chat?.id && cb.message?.message_id) {
        await fetch(`https://api.telegram.org/bot${botToken}/editMessageReplyMarkup`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: cb.message.chat.id,
            message_id: cb.message.message_id,
            reply_markup: { inline_keyboard: [[{ text: statusReply, callback_data: 'noop' }]] },
          }),
        }).catch(() => {});
      }
    }

    res.json({ ok: true });
  } catch (err) {
    res.json({ ok: true });
  }
});

module.exports = router;
