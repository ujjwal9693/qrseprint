import React, { useEffect, useState, useCallback } from 'react';
import { useParams, Link } from 'react-router-dom';
import { io } from 'socket.io-client';
import {
  FileText,
  CreditCard,
  Upload,
  Sparkles,
  RotateCw,
  CheckCircle2,
  Clock,
  Printer,
  Banknote,
  Smartphone,
  Scissors,
  ShieldCheck,
  Languages,
  AlertCircle,
  Tag,
  MessageCircle,
  Lock,
  Sparkle,
  Sun,
  Moon,
  History,
  FlipHorizontal,
  Crop,
  ChevronLeft,
  ChevronRight,
  Copy,
  ExternalLink,
  Loader2,
} from 'lucide-react';
import { QRCodeCanvas } from 'qrcode.react';
import SiteFooter from '../components/SiteFooter';
import InteractiveCropModal from '../components/InteractiveCropModal';
import { api, API_BASE } from '../utils/api';
import {
  loadImageFromFile,
  autoDetectCardBounds,
  composeA4Sheet,
} from '../utils/cardProcessor';
import { analyzePdfFile, renderPdfPage, parsePageRange } from '../utils/pdfHelper';
import { translations } from '../utils/i18n';

export default function CustomerPrintPage() {
  const { shopCode } = useParams();
  const [shop, setShop] = useState(null);
  const [loading, setLoading] = useState(true);
  const [lang, setLang] = useState('hi');
  const [darkMode, setDarkMode] = useState(() => localStorage.getItem('qrprint_dark') === '1');
  const [recentTokens, setRecentTokens] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('qrprint_recent_tokens') || '[]');
    } catch {
      return [];
    }
  });
  const [brightness, setBrightness] = useState(100);
  const [contrast, setContrast] = useState(100);
  const [flipH, setFlipH] = useState(false);

  // Print job state
  const [printType, setPrintType] = useState('id_card');
  const [cardPreset, setCardPreset] = useState('aadhaar');
  const [colorMode, setColorMode] = useState('bw');
  const [copies, setCopies] = useState(1);
  const [pageCount, setPageCount] = useState(1);
  const [pageRange, setPageRange] = useState('all');
  const [duplex, setDuplex] = useState(false);

  // Add-ons
  const [lamination, setLamination] = useState(false);
  const [binding, setBinding] = useState(false);
  const [urgent, setUrgent] = useState(false);

  // Files & AI Crop state
  const [pdfFile, setPdfFile] = useState(null);
  const [pdfDocObj, setPdfDocObj] = useState(null);
  const [pdfPreviewPage, setPdfPreviewPage] = useState(1);
  const [pdfPreviewUrl, setPdfPreviewUrl] = useState('');
  const [frontFile, setFrontFile] = useState(null);
  const [backFile, setBackFile] = useState(null);
  const [frontImgObj, setFrontImgObj] = useState(null);
  const [backImgObj, setBackImgObj] = useState(null);
  const [rawFrontImgObj, setRawFrontImgObj] = useState(null);
  const [rawBackImgObj, setRawBackImgObj] = useState(null);
  const [frontOpts, setFrontOpts] = useState({ crop: null, rotate: 0, detected: false });
  const [backOpts, setBackOpts] = useState({ crop: null, rotate: 0, detected: false });
  const [cropModalSide, setCropModalSide] = useState(null);
  const [layout, setLayout] = useState('side_by_side');
  const [showCutMarks] = useState(false);
  const [enhanceScan, setEnhanceScan] = useState(true);
  const [aiAnalyzing, setAiAnalyzing] = useState(false);
  const [composedA4, setComposedA4] = useState({ dataUrl: '', blob: null });
  const [savedSheets, setSavedSheets] = useState([]);
  const [previewSheetIdx, setPreviewSheetIdx] = useState(0);

  // Customer & Payment
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [notes, setNotes] = useState('');
  const [couponCode, setCouponCode] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState(null);
  const [couponError, setCouponError] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('cash'); // Cash default!

  // Submission & Live Tracking
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [submittedJob, setSubmittedJob] = useState(null);
  const [txRefInput, setTxRefInput] = useState('');
  const [verifyingPay, setVerifyingPay] = useState(false);
  const [payVerifyMsg, setPayVerifyMsg] = useState('');
  const [requiresTxId, setRequiresTxId] = useState(false);
  const [copiedUpi, setCopiedUpi] = useState(false);
  const [showPaySuccessAnim, setShowPaySuccessAnim] = useState(false);

  const t = translations[lang] || translations.en;

  useEffect(() => {
    async function fetchShop() {
      try {
        const endpoint = shopCode ? `/public/shop/${shopCode}` : '/public/shop';
        const { data } = await api.get(endpoint);
        setShop(data);
        if (data?.shopName) {
          document.title = data.tagline ? `${data.shopName} | ${data.tagline}` : data.shopName;
        }
        if (data?.theme?.defaultLang) setLang(data.theme.defaultLang);
        else setLang('hi');
        if (data?.features?.enableIdCardPrint === false && data?.features?.enablePdfPrint) {
          setPrintType('pdf');
        }
      } catch (err) {
        console.error('Failed to load shop:', err);
      } finally {
        setLoading(false);
      }
    }
    fetchShop();
  }, [shopCode]);

  // Auto-poll FamPay Gmail verification every 5s when online payment is pending
  useEffect(() => {
    if (
      !submittedJob?.tokenNumber ||
      submittedJob.paymentMethod !== 'online' ||
      submittedJob.paymentStatus === 'paid' ||
      requiresTxId
    ) {
      return;
    }

    let stopped = false;
    const checkPayment = async () => {
      if (stopped) return;
      try {
        const { data } = await api.post(`/public/jobs/${submittedJob.tokenNumber}/verify-fampay`, {
          transactionRef: txRefInput,
        });
        if (stopped) return;
        if (data.paid && data.job) {
          setSubmittedJob(data.job);
          setShowPaySuccessAnim(true);
          setTimeout(() => setShowPaySuccessAnim(false), 4500);
        } else if (data.requiresTransactionId) {
          setRequiresTxId(true);
          setPayVerifyMsg(data.message || 'Multiple same-amount payments found. Enter Transaction ID.');
        }
      } catch (_) {}
    };

    const interval = setInterval(checkPayment, 5000);
    return () => {
      stopped = true;
      clearInterval(interval);
    };
  }, [submittedJob?.tokenNumber, submittedJob?.paymentMethod, submittedJob?.paymentStatus, requiresTxId, txRefInput]);

  // Listen for live Shop Open/Close updates from Admin
  useEffect(() => {
    const socket = io(API_BASE);
    socket.on('shop_settings_updated', (patch) => {
      setShop((prev) => (prev ? { ...prev, ...patch } : prev));
    });
    return () => socket.disconnect();
  }, []);

  // Listen for live job status updates once submitted
  useEffect(() => {
    if (!submittedJob?.tokenNumber) return;
    const socket = io(API_BASE);
    const eventName = `job_update_${submittedJob.tokenNumber}`;
    socket.on(eventName, (updatedJob) => {
      setSubmittedJob((prev) => {
        if (prev && prev.paymentStatus !== 'paid' && updatedJob?.paymentStatus === 'paid') {
          setShowPaySuccessAnim(true);
          setTimeout(() => setShowPaySuccessAnim(false), 4500);
        }
        return updatedJob;
      });
    });
    return () => {
      socket.off(eventName);
      socket.disconnect();
    };
  }, [submittedJob?.tokenNumber]);

  const applyTrimToCrop = (img, baseCrop, trim) => {
    if (!img || !baseCrop) return baseCrop;
    const dxL = Math.round((trim.l / 100) * baseCrop.w);
    const dxR = Math.round((trim.r / 100) * baseCrop.w);
    const dyT = Math.round((trim.t / 100) * baseCrop.h);
    const dyB = Math.round((trim.b / 100) * baseCrop.h);
    return {
      x: Math.max(0, baseCrop.x + dxL),
      y: Math.max(0, baseCrop.y + dyT),
      w: Math.max(20, baseCrop.w - dxL - dxR),
      h: Math.max(20, baseCrop.h - dyT - dyB),
    };
  };

  // Re-compose A4 sheet whenever ID card / photo grid options change
  const regenerateA4 = useCallback(async () => {
    if (printType === 'pdf') return;
    if (!frontImgObj && !backImgObj) {
      setComposedA4({ dataUrl: '', blob: null });
      return;
    }
    const labelMap = {
      aadhaar: 'AADHAAR CARD (85.6mm × 54mm)',
      pan: 'PAN CARD (85.6mm × 54mm)',
      voter: 'VOTER ID (85.6mm × 54mm)',
      driving: 'DRIVING LICENSE (85.6mm × 54mm)',
      custom: 'CUSTOM DOCUMENT (AUTO-FIT ON A4)',
    };
    const res = await composeA4Sheet({
      printType,
      cardPreset,
      frontImg: frontImgObj,
      backImg: backImgObj,
      frontOpts: {
        ...frontOpts,
        crop: applyTrimToCrop(frontImgObj, frontOpts.crop, frontOpts.trim || { t: 0, b: 0, l: 0, r: 0 }),
        quad: frontOpts.quad || null,
        brightness,
        contrast,
        flipH,
      },
      backOpts: {
        ...backOpts,
        crop: applyTrimToCrop(backImgObj, backOpts.crop, backOpts.trim || { t: 0, b: 0, l: 0, r: 0 }),
        quad: backOpts.quad || null,
        brightness,
        contrast,
        flipH,
      },
      layout,
      showCutMarks,
      bwMode: colorMode === 'bw',
      enhanceScan,
      cardLabel: labelMap[cardPreset] || 'ID CARD',
    });
    setComposedA4(res);
  }, [
    printType,
    frontImgObj,
    backImgObj,
    frontOpts,
    backOpts,
    layout,
    showCutMarks,
    colorMode,
    enhanceScan,
    cardPreset,
    brightness,
    contrast,
    flipH,
  ]);

  useEffect(() => {
    if (cropModalSide) return;
    const timer = setTimeout(() => {
      regenerateA4();
    }, 60);
    return () => clearTimeout(timer);
  }, [regenerateA4, cropModalSide]);

  const handleCardUpload = async (side, file) => {
    if (!file) return;
    setAiAnalyzing(true);
    try {
      const rawImg = await loadImageFromFile(file);
      let targetImg = rawImg;
      let bounds = null;
      let aiRotate = 0;

      // 1. Try Python FastAPI OpenCV + Tesseract + CLAHE microservice via Express
      // Pre-resize large mobile camera photos to max 1200px JPEG (~180KB) so mobile & desktop behave identically & fast
      try {
        const tmpAi = document.createElement('canvas');
        const aiScale = Math.min(1, 1200 / Math.max(rawImg.width, rawImg.height));
        tmpAi.width = Math.max(1, Math.round(rawImg.width * aiScale));
        tmpAi.height = Math.max(1, Math.round(rawImg.height * aiScale));
        tmpAi.getContext('2d').drawImage(rawImg, 0, 0, tmpAi.width, tmpAi.height);
        const aiBlob = await new Promise((res) => tmpAi.toBlob(res, 'image/jpeg', 0.92));

        const aiForm = new FormData();
        aiForm.append('file', aiBlob || file, 'upload.jpg');
        aiForm.append('enhance', 'true');
        aiForm.append('side', side);
        aiForm.append('cardPreset', cardPreset);
        const { data: pyRes } = await api.post('/documents/crop', aiForm, {
          headers: { 'Content-Type': 'multipart/form-data' },
          timeout: 7000,
        });
        if (pyRes?.ok && pyRes.imageBase64) {
          const croppedImg = await new Promise((resolve, reject) => {
            const im = new Image();
            im.onload = () => resolve(im);
            im.onerror = reject;
            im.src = `data:image/png;base64,${pyRes.imageBase64}`;
          });
          targetImg = croppedImg;
          bounds = {
            x: 0,
            y: 0,
            w: croppedImg.width,
            h: croppedImg.height,
            quad: null,
            detected: true,
          };
        }
      } catch (_) {}

      // 2. Fast fallback to local browser CV (+ optional Gemini Vision) if Python service is offline/slow
      if (!bounds) {
        bounds = autoDetectCardBounds(rawImg, { side, cardPreset });
        aiRotate = bounds.autoRotate || 0;

        if (!bounds.detected || cardPreset === 'custom') {
          try {
            const tmp = document.createElement('canvas');
            const tw = Math.min(640, rawImg.width);
            const th = Math.round((rawImg.height / rawImg.width) * tw);
            tmp.width = tw;
            tmp.height = th;
            tmp.getContext('2d').drawImage(rawImg, 0, 0, tw, th);
            const b64 = tmp.toDataURL('image/jpeg', 0.8).split(',')[1];
            const { data: aiRes } = await api.post(
              '/public/ai-analyze-card',
              {
                imageBase64: b64,
                mimeType: 'image/jpeg',
                cardType: printType,
                side,
                cardPreset,
              },
              { timeout: 3500 }
            );
            if (aiRes?.aiAvailable && Array.isArray(aiRes.box) && aiRes.box.length === 4) {
              const [ymin, xmin, ymax, xmax] = aiRes.box;
              const ax = Math.max(0, Math.round((xmin / 1000) * rawImg.width));
              const ay = Math.max(0, Math.round((ymin / 1000) * rawImg.height));
              const aw = Math.min(rawImg.width - ax, Math.round(((xmax - xmin) / 1000) * rawImg.width));
              const ah = Math.min(rawImg.height - ay, Math.round(((ymax - ymin) / 1000) * rawImg.height));
              if (aw > 30 && ah > 30) {
                bounds = { x: ax, y: ay, w: aw, h: ah, detected: true };
              }
              if ([0, 90, 180, 270].includes(aiRes.rotate)) aiRotate = aiRes.rotate;
              if (aiRes.brightness) setBrightness(aiRes.brightness);
              if (aiRes.contrast) setContrast(aiRes.contrast);
            }
          } catch (_) {}
        }

        // Materialize the cropped region so the popup shows ONLY the cropped card (not the full background!)
        if (bounds && bounds.w > 20 && bounds.h > 20) {
          try {
            const c = document.createElement('canvas');
            const swap = aiRotate === 90 || aiRotate === 270;
            c.width = swap ? bounds.h : bounds.w;
            c.height = swap ? bounds.w : bounds.h;
            const cctx = c.getContext('2d');
            cctx.save();
            cctx.translate(c.width / 2, c.height / 2);
            if (aiRotate) cctx.rotate((aiRotate * Math.PI) / 180);
            cctx.drawImage(
              rawImg,
              bounds.x,
              bounds.y,
              bounds.w,
              bounds.h,
              -bounds.w / 2,
              -bounds.h / 2,
              bounds.w,
              bounds.h
            );
            cctx.restore();
            const croppedDataUrl = c.toDataURL('image/jpeg', 0.92);
            const croppedImg = await new Promise((resolve, reject) => {
              const im = new Image();
              im.onload = () => resolve(im);
              im.onerror = reject;
              im.src = croppedDataUrl;
            });
            targetImg = croppedImg;
            bounds = { x: 0, y: 0, w: croppedImg.width, h: croppedImg.height, quad: null, detected: true };
            aiRotate = 0;
          } catch (_) {}
        }
      }

      const optsObj = {
        crop: bounds,
        quad: bounds.quad || null,
        rotate: aiRotate,
        detected: bounds.detected,
        trim: { t: 0, b: 0, l: 0, r: 0 },
      };

      if (side === 'front') {
        setFrontFile(file);
        setRawFrontImgObj(rawImg);
        setFrontImgObj(targetImg);
        setFrontOpts(optsObj);
      } else {
        setBackFile(file);
        setRawBackImgObj(rawImg);
        setBackImgObj(targetImg);
        setBackOpts(optsObj);
      }
      // Open instant crop & preview popup right away so user sees what AI cropped and can save or adjust
      setCropModalSide(side);
    } catch (err) {
      console.error('Image load error:', err);
    } finally {
      setTimeout(() => setAiAnalyzing(false), 300);
    }
  };

  const handlePdfUpload = async (file) => {
    if (!file) return;
    setPdfFile(file);
    setPdfPreviewPage(1);
    setPageRange('all');
    if (file.type === 'application/pdf') {
      const info = await analyzePdfFile(file);
      setPageCount(info.pageCount);
      setPdfDocObj(info.pdfDoc || null);
      setPdfPreviewUrl(info.previewUrl || '');
    } else {
      setPageCount(1);
      setPdfDocObj(null);
      setPdfPreviewUrl(URL.createObjectURL(file));
    }
  };

  const handleChangePdfPage = async (nextPage) => {
    if (!pdfDocObj) return;
    const clamped = Math.max(1, Math.min(pageCount, nextPage));
    setPdfPreviewPage(clamped);
    const url = await renderPdfPage(pdfDocObj, clamped);
    setPdfPreviewUrl(url);
  };

  const parsedRange =
    printType === 'pdf'
      ? parsePageRange(pageRange, pageCount)
      : { count: 1, pages: new Set([1]) };
  const effectivePdfPages = parsedRange.count;

  const activeSheetCount =
    printType === 'id_card'
      ? savedSheets.length + (frontFile || backFile || savedSheets.length === 0 ? 1 : 0)
      : 1;

  // Price calculation (mirrors backend)
  const calculateSubtotal = () => {
    if (!shop?.pricing) return 0;
    const p = shop.pricing;
    let basePerCopy = 0;
    if (printType === 'id_card') {
      const sheetFee = colorMode === 'color' ? p.idCardSheetColor : p.idCardSheetBw;
      basePerCopy = sheetFee * Math.max(1, activeSheetCount);
    } else {
      const perPage = colorMode === 'color' ? p.colorPerPage : p.bwPerPage;
      basePerCopy = perPage * Math.max(1, effectivePdfPages);
    }
    let total = basePerCopy * Math.max(1, copies);
    if (lamination && shop.features?.enableLamination) {
      total += p.laminationFee * copies * Math.max(1, activeSheetCount);
    }
    if (binding && shop.features?.enableBinding) total += p.spiralBindingFee;
    if (urgent && shop.features?.enableUrgentQueue) total += p.urgentPriorityFee;
    return Math.round(total);
  };

  const subtotal = calculateSubtotal();
  const discount = appliedCoupon ? appliedCoupon.discountAmount : 0;
  const totalPages = (printType === 'pdf' ? effectivePdfPages : activeSheetCount) * Math.max(1, copies);
  const bulkDiscount =
    shop?.pricing?.bulkDiscountMinPages > 0 &&
    shop?.pricing?.bulkDiscountPercent > 0 &&
    totalPages >= shop.pricing.bulkDiscountMinPages
      ? Math.round((subtotal * shop.pricing.bulkDiscountPercent) / 100)
      : 0;
  const finalTotal = Math.max(0, subtotal - discount - bulkDiscount);

  const handleApplyCoupon = async () => {
    setCouponError('');
    if (!couponCode.trim()) return;
    try {
      const { data } = await api.post('/public/coupons/validate', {
        code: couponCode,
        orderAmount: subtotal,
      });
      setAppliedCoupon(data);
    } catch (err) {
      setAppliedCoupon(null);
      setCouponError(err.response?.data?.error || 'Invalid coupon');
    }
  };

  const handleSubmitPrint = async (e) => {
    e.preventDefault();
    setSubmitError('');

    if (shop?.features?.requireCustomerPhone && !customerPhone.trim()) {
      setSubmitError('Please enter your phone number.');
      return;
    }

    const formData = new FormData();
    formData.append('shopCode', shop?.shopCode || 'QRPRINT01');
    formData.append('printType', printType);
    formData.append('cardPreset', printType === 'id_card' ? cardPreset : 'none');
    formData.append('colorMode', colorMode);
    formData.append('copies', String(copies));
    formData.append('pageCount', String(printType === 'pdf' ? pageCount : 1));
    formData.append('pageRange', pageRange);
    formData.append('duplex', String(duplex));
    formData.append('lamination', String(lamination));
    formData.append('binding', String(binding));
    formData.append('urgent', String(urgent));
    formData.append('customerName', customerName || 'Walk-in Customer');
    formData.append('customerPhone', customerPhone);
    formData.append('notes', notes);
    formData.append('paymentMethod', paymentMethod);
    if (appliedCoupon?.code) {
      formData.append('couponCode', appliedCoupon.code);
    }

    if (printType === 'pdf') {
      if (!pdfFile) {
        setSubmitError('Please upload a PDF or document image first.');
        return;
      }
      formData.append('files', pdfFile);
    } else {
      if (!frontFile && !backFile && savedSheets.length === 0) {
        setSubmitError('Please upload at least one card image.');
        return;
      }
      let sheetTotal = 0;
      savedSheets.forEach((s, idx) => {
        if (s.frontFile) formData.append('files', s.frontFile);
        if (s.backFile) formData.append('files', s.backFile);
        if (s.composedA4?.blob) {
          formData.append('composedA4', s.composedA4.blob, `a4-sheet-${idx + 1}.png`);
          sheetTotal++;
        }
      });
      if (frontFile || backFile) {
        if (frontFile) formData.append('files', frontFile);
        if (backFile) formData.append('files', backFile);
        if (composedA4.blob) {
          formData.append('composedA4', composedA4.blob, `a4-sheet-${savedSheets.length + 1}.png`);
          sheetTotal++;
        }
      }
      formData.append('sheetCount', String(Math.max(1, sheetTotal)));
    }

    setSubmitting(true);
    try {
      const { data } = await api.post('/public/jobs', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      setSubmittedJob(data);
      const updatedRecent = [data.tokenNumber, ...recentTokens.filter((x) => x !== data.tokenNumber)].slice(0, 5);
      setRecentTokens(updatedRecent);
      localStorage.setItem('qrprint_recent_tokens', JSON.stringify(updatedRecent));
    } catch (err) {
      setSubmitError(err.response?.data?.error || 'Failed to send print request.');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <div className="animate-spin rounded-full h-10 w-10 border-4 border-indigo-600 border-t-transparent" />
      </div>
    );
  }

  const primaryColor = shop?.theme?.primaryColor || '#4f46e5';

  // Live Tracking View after submission
  if (submittedJob) {
    const statusMap = {
      pending: { label: 'Waiting for Admin Approval', color: 'bg-amber-100 text-amber-800', icon: Clock },
      approved: { label: 'Approved & Sent to Printer', color: 'bg-blue-100 text-blue-800', icon: Printer },
      printing: { label: 'Printing in Progress...', color: 'bg-indigo-100 text-indigo-800', icon: Printer },
      completed: { label: 'Printed & Ready for Pickup!', color: 'bg-emerald-100 text-emerald-800', icon: CheckCircle2 },
      rejected: { label: 'Request Rejected', color: 'bg-rose-100 text-rose-800', icon: AlertCircle },
    };
    const st = statusMap[submittedJob.status] || statusMap.pending;
    const StatusIcon = st.icon;
    const waText = encodeURIComponent(
      `Hi ${shop?.shopName}, I sent a print job!\nToken: ${submittedJob.tokenNumber}\nAmount: ₹${submittedJob.totalAmount} (Cash)`
    );

    const isOnlineGatewayActive =
      submittedJob.paymentMethod === 'online' &&
      submittedJob.paymentStatus !== 'paid' &&
      Boolean(shop?.paymentGateway?.upiId);

    return (
      <div className="min-h-screen bg-slate-100 py-6 sm:py-10 px-3 sm:px-6">
        {/* Payment Success Animation Modal */}
        {showPaySuccessAnim && (
          <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4">
            <style>{`
              @keyframes ndsPopIn {
                0% { opacity: 0; transform: scale(0.72) translateY(16px); }
                65% { opacity: 1; transform: scale(1.04) translateY(-2px); }
                100% { opacity: 1; transform: scale(1) translateY(0); }
              }
              @keyframes ndsCheckDraw {
                0% { stroke-dashoffset: 48; }
                100% { stroke-dashoffset: 0; }
              }
              .nds-pop-in { animation: ndsPopIn 0.45s cubic-bezier(0.22, 1, 0.36, 1) forwards; }
              .nds-check-path { stroke-dasharray: 48; stroke-dashoffset: 48; animation: ndsCheckDraw 0.55s ease-out 0.18s forwards; }
            `}</style>
            <div className="nds-pop-in bg-white rounded-3xl p-8 max-w-sm w-full text-center shadow-2xl space-y-4 border border-emerald-100">
              <div className="relative mx-auto w-24 h-24 flex items-center justify-center">
                <span className="absolute inset-0 rounded-full bg-emerald-400/35 animate-ping" />
                <span className="absolute -inset-2 rounded-full border-2 border-emerald-300/60 animate-pulse" />
                <div className="relative w-20 h-20 rounded-full bg-gradient-to-br from-emerald-400 to-teal-600 text-white flex items-center justify-center shadow-xl shadow-emerald-500/40">
                  <svg viewBox="0 0 36 36" className="w-11 h-11" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round">
                    <path className="nds-check-path" d="M8 18.5 L15 25.5 L28 11.5" />
                  </svg>
                </div>
              </div>
              <div className="inline-block px-3 py-1 rounded-full bg-emerald-50 text-emerald-700 text-[11px] font-extrabold uppercase tracking-wider">
                NDS Payment Gateway
              </div>
              <h2 className="text-2xl font-black text-slate-900">Payment Successful!</h2>
              <p className="text-sm text-slate-600">
                Received <strong className="text-emerald-600">₹{submittedJob.totalAmount}</strong> • Order Confirmed
              </p>
              {(submittedJob.matchedTransactionId || submittedJob.matchedUtr) && (
                <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs font-mono text-slate-700">
                  {submittedJob.matchedTransactionId && <div>TX: {submittedJob.matchedTransactionId}</div>}
                  {submittedJob.matchedUtr && <div>UTR: {submittedJob.matchedUtr}</div>}
                </div>
              )}
              <button
                type="button"
                onClick={() => setShowPaySuccessAnim(false)}
                className="w-full py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-md shadow-emerald-500/20 transition"
              >
                Continue to Order Status
              </button>
            </div>
          </div>
        )}

        <div className={`${isOnlineGatewayActive ? 'max-w-4xl' : 'max-w-lg'} mx-auto`}>
          {isOnlineGatewayActive ? (() => {
            const upiId = shop.paymentGateway.upiId.trim();
            const displayMerchant =
              shop?.shopName ||
              (shop?.paymentGateway?.merchantName && shop.paymentGateway.merchantName !== 'QR Se Print'
                ? shop.paymentGateway.merchantName
                : 'Merchant');
            const pn = encodeURIComponent(displayMerchant);
            const tn = encodeURIComponent(submittedJob.paymentRef || submittedJob.tokenNumber);
            const upiLink = `upi://pay?pa=${encodeURIComponent(upiId)}&pn=${pn}&am=${submittedJob.totalAmount}&cu=INR&tn=${tn}`;

            const handleVerifyPayment = async () => {
              setVerifyingPay(true);
              setPayVerifyMsg('');
              try {
                const { data } = await api.post(`/public/jobs/${submittedJob.tokenNumber}/verify-fampay`, {
                  transactionRef: txRefInput,
                });
                if (data.paid && data.job) {
                  setSubmittedJob(data.job);
                  setPayVerifyMsg('Payment verified successfully!');
                  setShowPaySuccessAnim(true);
                  setTimeout(() => setShowPaySuccessAnim(false), 4500);
                } else {
                  setRequiresTxId(Boolean(data.requiresTransactionId));
                  setPayVerifyMsg(data.message || 'Payment not confirmed yet. Please wait a moment.');
                }
              } catch (err) {
                setPayVerifyMsg(err.response?.data?.message || 'Verification failed. Please check UTR.');
              } finally {
                setVerifyingPay(false);
              }
            };

            return (
              <div className="bg-white rounded-3xl shadow-2xl border border-slate-200/80 overflow-hidden">
                {/* Top Gateway Brand Header */}
                <div className="bg-gradient-to-r from-slate-900 via-slate-800 to-emerald-950 text-white px-5 sm:px-8 py-4 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-emerald-400 to-teal-600 flex items-center justify-center font-black text-slate-950 text-sm shadow-lg shadow-emerald-500/25">
                      NDS
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-extrabold text-sm sm:text-base tracking-tight">NDS Payment Gateway</span>
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-400/30">
                          VERIFIED
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-300">
                        Paying to {displayMerchant}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-4 ml-auto">
                    <div className="text-right">
                      <div className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">
                        Token {submittedJob.tokenNumber}
                      </div>
                      <div className="text-xl sm:text-2xl font-black text-emerald-400">
                        ₹{submittedJob.totalAmount}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Left-to-Right Responsive Split Body */}
                <div className="grid grid-cols-1 md:grid-cols-12">
                  {/* LEFT PANEL: Scan QR + Order Summary */}
                  <div className="md:col-span-5 bg-slate-50/90 border-b md:border-b-0 md:border-r border-slate-200 p-5 sm:p-7 flex flex-col justify-between gap-5">
                    <div>
                      <div className="flex items-center justify-between mb-3">
                        <span className="text-xs font-extrabold uppercase tracking-wider text-slate-500">
                          Scan &amp; Pay via QR
                        </span>
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800">
                          AWAITING PAYMENT
                        </span>
                      </div>

                      <div className="bg-white rounded-2xl p-5 border border-slate-200 shadow-sm flex flex-col items-center gap-3">
                        <div className="p-2.5 rounded-xl border-2 border-dashed border-emerald-500/50 bg-white">
                          <QRCodeCanvas value={upiLink} size={176} level="M" includeMargin={false} />
                        </div>
                        <div className="flex flex-wrap items-center justify-center gap-1.5 text-[10px] font-bold text-slate-600">
                          <span className="px-2 py-0.5 rounded-md bg-slate-100">GPay</span>
                          <span className="px-2 py-0.5 rounded-md bg-slate-100">PhonePe</span>
                          <span className="px-2 py-0.5 rounded-md bg-slate-100">Paytm</span>
                          <span className="px-2 py-0.5 rounded-md bg-slate-100">BHIM</span>
                        </div>
                      </div>
                    </div>

                    {/* Compact Order Summary */}
                    <div className="bg-white rounded-2xl p-4 border border-slate-200 text-xs space-y-2">
                      <div className="flex justify-between">
                        <span className="text-slate-500">Order Token</span>
                        <span className="font-extrabold text-slate-900">{submittedJob.tokenNumber}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-500">Customer</span>
                        <span className="font-semibold text-slate-800">{submittedJob.customerName}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-500">Print Details</span>
                        <span className="font-semibold text-slate-800 uppercase">
                          {submittedJob.printType.replace('_', ' ')} • {submittedJob.copies}×{submittedJob.pageCount}pg
                        </span>
                      </div>
                      <div className="pt-2 border-t border-slate-100 flex justify-between items-center">
                        <span className="font-bold text-slate-700">Total Payable</span>
                        <span className="font-black text-base text-emerald-700">₹{submittedJob.totalAmount}</span>
                      </div>
                    </div>
                  </div>

                  {/* RIGHT PANEL: Direct App Pay + UPI ID + Live Verification */}
                  <div className="md:col-span-7 p-5 sm:p-7 flex flex-col justify-between gap-5">
                    <div className="space-y-4">
                      <div>
                        <h3 className="text-base sm:text-lg font-extrabold text-slate-900">
                          Choose Payment Option
                        </h3>
                        <p className="text-xs text-slate-500 mt-0.5">
                          Complete your ₹{submittedJob.totalAmount} payment using any UPI app or copy the Merchant UPI ID.
                        </p>
                      </div>

                      {/* Direct UPI App Launch */}
                      <a
                        href={upiLink}
                        className="w-full py-3.5 px-4 rounded-xl bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-700 hover:to-blue-700 text-white font-bold text-sm flex items-center justify-center gap-2 shadow-md shadow-indigo-500/20 transition"
                      >
                        <ExternalLink className="w-4 h-4" /> Pay ₹{submittedJob.totalAmount} via UPI App
                      </a>

                      {/* Copy Merchant UPI ID */}
                      <div className="bg-slate-50 rounded-xl p-3.5 border border-slate-200 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-[10px] text-slate-400 uppercase font-bold tracking-wider">
                            Merchant UPI ID
                          </div>
                          <div className="font-bold text-sm text-slate-900 truncate select-all">{upiId}</div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard?.writeText(upiId);
                            setCopiedUpi(true);
                            setTimeout(() => setCopiedUpi(false), 2000);
                          }}
                          className="px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center gap-1.5 shrink-0 transition"
                        >
                          <Copy className="w-3.5 h-3.5" /> {copiedUpi ? 'Copied!' : 'Copy'}
                        </button>
                      </div>

                      {/* Live Auto-Verification Banner */}
                      <div className="flex items-center justify-between gap-2 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 py-2.5 px-3.5 rounded-xl">
                        <span className="inline-flex items-center gap-2">
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-600" />
                          Verifying payment status automatically...
                        </span>
                        <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                      </div>

                      {/* Optional / Required UTR / Transaction ID Box */}
                      <div className="pt-2 border-t border-slate-100 space-y-2.5">
                        <label className="block text-xs font-bold text-slate-700">
                          {requiresTxId
                            ? 'Required: Enter 12-digit UTR / Transaction ID'
                            : 'Already paid? Enter UTR / Transaction ID (Optional)'}
                        </label>
                        <div className="flex flex-col sm:flex-row gap-2">
                          <input
                            type="text"
                            placeholder="Enter 12-digit UTR or Transaction Ref"
                            value={txRefInput}
                            onChange={(e) => setTxRefInput(e.target.value)}
                            className={`flex-1 px-3.5 py-2.5 rounded-xl border text-xs bg-white uppercase font-semibold ${
                              requiresTxId ? 'border-amber-500 ring-2 ring-amber-200' : 'border-slate-300'
                            }`}
                          />
                          <button
                            type="button"
                            onClick={handleVerifyPayment}
                            disabled={verifyingPay}
                            className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs inline-flex items-center justify-center gap-1.5 disabled:opacity-60 shrink-0 transition"
                          >
                            {verifyingPay ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                            {verifyingPay ? 'Verifying...' : 'Verify Payment'}
                          </button>
                        </div>
                        {payVerifyMsg && (
                          <p className="text-xs font-semibold text-indigo-700">{payVerifyMsg}</p>
                        )}
                      </div>
                    </div>

                    <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                      <span>🔒 256-bit Secured • NDS Payment Gateway</span>
                      <button
                        type="button"
                        onClick={() => window.location.reload()}
                        className="text-slate-600 hover:text-slate-900 font-semibold underline"
                      >
                        Cancel / New Print
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })() : (
            <div className="bg-white rounded-3xl shadow-xl border border-slate-100 p-6 sm:p-8 text-center">
              <div className="inline-flex items-center justify-center w-16 h-16 rounded-2xl bg-indigo-50 text-indigo-600 mb-4">
                <StatusIcon className="w-8 h-8" />
              </div>
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">Your Print Token</p>
              <h1 className="text-4xl font-extrabold text-slate-900 mt-1">{submittedJob.tokenNumber}</h1>
              <div className={`inline-flex items-center gap-2 px-4 py-1.5 rounded-full text-sm font-semibold mt-4 ${st.color}`}>
                <StatusIcon className="w-4 h-4" />
                {st.label}
              </div>

              {submittedJob.status === 'rejected' && submittedJob.rejectionReason && (
                <div className="mt-4 p-3 rounded-xl bg-rose-50 text-rose-700 text-sm">
                  Reason: {submittedJob.rejectionReason}
                </div>
              )}

              {submittedJob.paymentStatus === 'paid' && (
                <div className="mt-4 p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold">
                  ✅ Payment Verified via NDS Payment Gateway (₹{submittedJob.totalAmount})
                  {submittedJob.matchedTransactionId ? ` • TX: ${submittedJob.matchedTransactionId}` : ''}
                  {submittedJob.matchedUtr ? ` • UTR: ${submittedJob.matchedUtr}` : ''}
                </div>
              )}

              <div className="mt-6 bg-slate-50 rounded-2xl p-4 text-left space-y-2 text-sm">
                <div className="flex justify-between">
                  <span className="text-slate-500">Customer</span>
                  <span className="font-semibold text-slate-800">{submittedJob.customerName}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Type</span>
                  <span className="font-semibold text-slate-800 uppercase">{submittedJob.printType.replace('_', ' ')}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Copies / Pages</span>
                  <span className="font-semibold text-slate-800">
                    {submittedJob.copies} × {submittedJob.pageCount} page(s) ({submittedJob.colorMode.toUpperCase()})
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Payment</span>
                  <span className="font-semibold text-emerald-700 uppercase">
                    {submittedJob.paymentMethod} • {submittedJob.paymentStatus} (₹{submittedJob.totalAmount})
                  </span>
                </div>
              </div>

              <div className="mt-6 flex flex-col sm:flex-row gap-3">
                {shop?.whatsappNumber && (
                  <a
                    href={`https://wa.me/${shop.whatsappNumber}?text=${waText}`}
                    target="_blank"
                    rel="noreferrer"
                    className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-sm transition"
                  >
                    <MessageCircle className="w-4 h-4" />
                    Share on WhatsApp
                  </a>
                )}
                <button
                  onClick={() => window.location.reload()}
                  className="flex-1 px-4 py-3 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-semibold text-sm transition"
                >
                  Print Another File
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  const waPrimary = darkMode ? '#202C33' : '#075E54';
  const waBg = darkMode ? 'bg-[#0B141A] text-slate-100' : 'bg-[#EFEAE2] text-slate-900';
  const cardCls = darkMode
    ? 'bg-[#202C33] border-slate-700/70 text-slate-100 shadow-lg shadow-black/25'
    : 'bg-white border-emerald-900/10 text-slate-900 shadow-sm';
  const headingCls = darkMode ? 'text-slate-100' : 'text-slate-800';
  const subTextCls = darkMode ? 'text-slate-400' : 'text-slate-500';
  const inputCls = darkMode
    ? 'bg-[#2A3942] border-slate-700 text-slate-100 placeholder-slate-400'
    : 'bg-white border-slate-300 text-slate-900';
  const optionIdleCls = darkMode
    ? 'border-slate-700 bg-[#2A3942]/70 text-slate-100 hover:border-emerald-500/60'
    : 'border-slate-200 bg-white text-slate-900 hover:border-emerald-400';
  const optionActiveCls = darkMode
    ? 'border-[#00A884] bg-[#00A884]/15 text-white'
    : 'border-[#075E54] bg-emerald-50/70 text-slate-900';
  const uploadBoxCls = darkMode
    ? 'border-slate-600 bg-[#2A3942]/50 hover:border-[#00A884] text-slate-200'
    : 'border-emerald-300 bg-emerald-50/30 hover:border-[#075E54] text-slate-700';
  const previewBgCls = darkMode ? 'bg-[#111B21] border border-slate-800' : 'bg-[#E5DDD5]';
  const navBtnCls = darkMode
    ? 'border-white/15 bg-white/10 text-white hover:bg-white/20'
    : 'border-white/25 bg-white/15 text-white hover:bg-white/25';

  const handleAddAnotherSheet = () => {
    if (!frontFile && !backFile) return;
    const newSheet = {
      id: Date.now(),
      cardPreset,
      frontFile,
      backFile,
      composedA4,
    };
    setSavedSheets((prev) => [...prev, newSheet]);
    setFrontFile(null);
    setBackFile(null);
    setFrontImgObj(null);
    setBackImgObj(null);
    setRawFrontImgObj(null);
    setRawBackImgObj(null);
    setFrontOpts({ crop: null, rotate: 0, detected: false, trim: { t: 0, b: 0, l: 0, r: 0 } });
    setBackOpts({ crop: null, rotate: 0, detected: false, trim: { t: 0, b: 0, l: 0, r: 0 } });
    setComposedA4({ dataUrl: '', blob: null });
    setPreviewSheetIdx(savedSheets.length + 1);
  };

  return (
    <div className={`min-h-screen flex flex-col ${waBg}`}>
      {/* WhatsApp-Style Top Header */}
      <header
        className="sticky top-0 z-30 text-white shadow-md"
        style={{ backgroundColor: waPrimary }}
      >
        <div className="max-w-5xl mx-auto px-3 sm:px-4 py-2.5 sm:py-3 flex flex-wrap items-center justify-between gap-2 sm:gap-3">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <div
              className="w-9 h-9 sm:w-10 sm:h-10 rounded-full flex items-center justify-center text-white font-bold shadow-sm shrink-0 bg-[#25D366]"
            >
              <Printer className="w-4 h-4 sm:w-5 sm:h-5" />
            </div>
            <div className="min-w-0">
              <h1 className="font-bold text-sm sm:text-lg truncate text-white">{shop?.shopName || 'QR Se Print'}</h1>
              <p className="text-[11px] sm:text-xs text-emerald-100/90 truncate">{shop?.tagline}</p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold ${
                shop?.isOpen ? 'bg-[#25D366]/25 text-emerald-100' : 'bg-rose-500/30 text-rose-100'
              }`}
            >
              <span className={`w-2 h-2 rounded-full ${shop?.isOpen ? 'bg-[#25D366]' : 'bg-rose-400'}`} />
              {shop?.isOpen ? t.openBadge : t.closedBadge}
            </span>

            <button
              onClick={() => {
                const next = !darkMode;
                setDarkMode(next);
                localStorage.setItem('qrprint_dark', next ? '1' : '0');
              }}
              className={`p-1.5 rounded-lg border text-xs transition ${navBtnCls}`}
              title="Toggle Dark Mode"
            >
              {darkMode ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-slate-600" />}
            </button>

            <button
              onClick={() => setLang(lang === 'en' ? 'hi' : 'en')}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs font-semibold transition ${navBtnCls}`}
              title="Switch Language"
            >
              <Languages className="w-3.5 h-3.5" />
              {lang === 'en' ? 'हिंदी' : 'EN'}
            </button>

            <Link
              to="/track"
              className={`hidden sm:inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border text-xs font-semibold transition ${navBtnCls}`}
            >
              Track Token
            </Link>
            <Link
              to="/admin"
              className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border text-xs font-semibold transition ${navBtnCls}`}
            >
              Admin
            </Link>
          </div>
        </div>
      </header>

      {/* Announcement Banner */}
      {shop?.announcement && (
        <div
          className="text-white text-center text-xs sm:text-sm py-2 px-4 font-medium"
          style={{ backgroundColor: primaryColor }}
        >
          <Sparkle className="w-3.5 h-3.5 inline mr-1.5 -mt-0.5" />
          {shop.announcement}
        </div>
      )}

      {/* Shop Closed Overlay */}
      {shop && !shop.isOpen ? (() => {
        const parseTimeToMins = (str) => {
          const m = String(str || '').trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)?$/i);
          if (!m) return null;
          let h = parseInt(m[1], 10);
          const min = parseInt(m[2], 10);
          const ampm = m[3]?.toUpperCase();
          if (ampm === 'PM' && h < 12) h += 12;
          if (ampm === 'AM' && h === 12) h = 0;
          return h * 60 + min;
        };
        let isWithinHours = true;
        if (shop.openHours && shop.openHours.includes('-')) {
          const [startStr, endStr] = shop.openHours.split('-');
          const startM = parseTimeToMins(startStr);
          const endM = parseTimeToMins(endStr);
          if (startM !== null && endM !== null) {
            const now = new Date();
            const curM = now.getHours() * 60 + now.getMinutes();
            isWithinHours = endM >= startM ? (curM >= startM && curM <= endM) : (curM >= startM || curM <= endM);
          }
        }
        const isHi = lang !== 'en';
        const titleText = isWithinHours
          ? (isHi ? 'प्रिंटिंग अभी बंद है' : 'Printing is Temporarily Paused')
          : (isHi ? 'दुकान बंद हो गई है' : 'Shop is Closed for Today');
        const bodyText = isWithinHours
          ? (isHi
              ? 'प्रिंटिंग अभी बंद है, एडमिन अभी व्यस्त हैं। कृपया कुछ समय बाद फिर से चेक करें।'
              : 'Printing is currently paused as the admin is busy. Please check back after some time.')
          : (isHi
              ? 'दुकान अभी बंद हो गई है, अब कल वर्किंग टाइम में प्रयास करें।'
              : 'Shop is closed for today. Please try again tomorrow during working hours.');

        return (
          <div className="max-w-xl mx-auto mt-12 px-4">
            <div className="bg-white rounded-3xl shadow-lg border border-rose-100 p-8 text-center">
              <div className="w-16 h-16 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center mx-auto mb-4">
                <Clock className="w-8 h-8" />
              </div>
              <h2 className="text-2xl font-bold text-slate-900">{titleText}</h2>
              <p className="text-slate-600 mt-2">{bodyText}</p>
              <p className="text-sm text-slate-400 mt-4">
                {isHi ? 'समय' : 'Hours'}: {shop.openHours}
              </p>
            </div>
          </div>
        );
      })() : (
        <main className="max-w-5xl mx-auto px-4 mt-6">
          {/* Hero & Live Queue Info */}
          <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className={`text-2xl sm:text-3xl font-extrabold ${darkMode ? 'text-white' : 'text-slate-900'}`}>
                {shop?.theme?.heroTitle || 'Instant Smart Printing'}
              </h2>
              <p className={`text-sm sm:text-base mt-1 ${darkMode ? 'text-slate-400' : 'text-slate-600'}`}>
                {shop?.theme?.heroSubtitle}
              </p>
            </div>
            {shop?.queueStats && (
              <div
                className={`flex items-center gap-2 text-xs font-semibold px-3 py-1.5 rounded-full border ${
                  darkMode
                    ? 'bg-indigo-950/70 text-indigo-300 border-indigo-800'
                    : 'bg-indigo-50 text-indigo-700 border-indigo-100'
                }`}
              >
                <Clock className="w-3.5 h-3.5" />
                Queue: {shop.queueStats.pendingCount} pending (~{shop.queueStats.estimatedWaitMinutes} min wait)
              </div>
            )}
          </div>

          {/* Recent Tokens Quick Bar */}
          {recentTokens.length > 0 && (
            <div className="mb-5 flex flex-wrap items-center gap-2 text-xs">
              <span className={`inline-flex items-center gap-1 font-semibold ${subTextCls}`}>
                <History className="w-3.5 h-3.5" /> Recent Tokens:
              </span>
              {recentTokens.map((tok) => (
                <Link
                  key={tok}
                  to={`/track/${tok}`}
                  className={`px-2.5 py-1 rounded-full border font-bold transition ${
                    darkMode
                      ? 'bg-slate-900 border-slate-700 text-indigo-300 hover:bg-slate-800'
                      : 'bg-white border-slate-200 text-indigo-600 hover:bg-indigo-50'
                  }`}
                >
                  {tok}
                </Link>
              ))}
            </div>
          )}

          <form onSubmit={handleSubmitPrint} className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Left Column: Steps 1 & 2 */}
            <div className="lg:col-span-7 space-y-6">
              {/* Step 1: Print Type */}
              <section className={`rounded-2xl border p-5 ${cardCls}`}>
                <h3 className={`font-bold mb-3 ${headingCls}`}>{t.selectPrintType}</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {shop?.features?.enableIdCardPrint !== false && (
                    <button
                      type="button"
                      onClick={() => setPrintType('id_card')}
                      className={`p-3.5 rounded-xl border-2 text-left transition ${
                        printType === 'id_card' ? optionActiveCls : optionIdleCls
                      }`}
                    >
                      <CreditCard className="w-6 h-6 text-indigo-500 mb-2" />
                      <div className="font-bold text-sm">{t.idCardPrint}</div>
                      <div className={`text-xs mt-0.5 ${subTextCls}`}>{t.idCardDesc}</div>
                    </button>
                  )}

                  {shop?.features?.enablePdfPrint !== false && (
                    <button
                      type="button"
                      onClick={() => setPrintType('pdf')}
                      className={`p-3.5 rounded-xl border-2 text-left transition ${
                        printType === 'pdf' ? optionActiveCls : optionIdleCls
                      }`}
                    >
                      <FileText className="w-6 h-6 text-indigo-500 mb-2" />
                      <div className="font-bold text-sm">{t.pdfPrint}</div>
                      <div className={`text-xs mt-0.5 ${subTextCls}`}>{t.pdfDesc}</div>
                    </button>
                  )}
                </div>
              </section>

              {/* Step 2: Upload & AI Auto-Crop */}
              <section className={`rounded-2xl border p-5 ${cardCls}`}>
                <div className="flex items-center justify-between mb-3">
                  <h3 className={`font-bold ${headingCls}`}>{t.uploadFiles}</h3>
                  {aiAnalyzing && (
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-500 animate-pulse">
                      <Sparkles className="w-3.5 h-3.5" /> AI Auto-Cropping...
                    </span>
                  )}
                </div>

                {printType === 'pdf' ? (
                  <div>
                    <label className={`flex flex-col items-center justify-center border-2 border-dashed rounded-2xl p-6 cursor-pointer transition ${uploadBoxCls}`}>
                      <Upload className="w-8 h-8 text-indigo-500 mb-2" />
                      <span className="font-semibold text-sm">
                        {pdfFile ? pdfFile.name : 'Tap to upload PDF or Image'}
                      </span>
                      <span className="text-xs text-slate-400 mt-1">PDF, JPG, PNG up to 25MB</span>
                      <input
                        type="file"
                        accept="application/pdf,image/*"
                        className="hidden"
                        onChange={(e) => handlePdfUpload(e.target.files?.[0])}
                      />
                    </label>

                    {pdfFile && (
                      <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div className={`p-3 rounded-xl border text-xs space-y-1.5 ${darkMode ? 'bg-slate-800/70 border-slate-700 text-slate-200' : 'bg-slate-50 border-slate-200 text-slate-700'}`}>
                          <div className="flex items-center justify-between font-semibold">
                            <span>Detected Pages: {pageCount}</span>
                            <span className="text-indigo-500">Billing: {effectivePdfPages} pg</span>
                          </div>
                          <label className={`block mt-1 ${subTextCls}`}>Page Range (e.g. all or 1-3, 5)</label>
                          <input
                            type="text"
                            value={pageRange}
                            onChange={(e) => setPageRange(e.target.value)}
                            className={`w-full px-2.5 py-1.5 rounded-lg border text-sm ${inputCls}`}
                          />
                        </div>
                        <div className={`p-3 rounded-xl border flex items-center justify-between ${darkMode ? 'bg-slate-800/70 border-slate-700 text-slate-200' : 'bg-slate-50 border-slate-200 text-slate-800'}`}>
                          <span className="text-sm font-medium">Double-Sided (Duplex)</span>
                          <input
                            type="checkbox"
                            checked={duplex}
                            onChange={(e) => setDuplex(e.target.checked)}
                            className="w-4 h-4 accent-indigo-600"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="space-y-4">
                    {printType === 'id_card' && (
                      <div className="flex flex-wrap gap-2">
                        {[
                          { id: 'aadhaar', label: 'Aadhaar Card (Front & Back)' },
                          { id: 'pan', label: 'PAN Card (Single Side)' },
                          { id: 'custom', label: 'Custom Card' },
                        ].map((preset) => (
                          <button
                            key={preset.id}
                            type="button"
                            onClick={() => {
                              setCardPreset(preset.id);
                              if (preset.id === 'pan') {
                                setBackFile(null);
                                setBackImgObj(null);
                              }
                            }}
                            className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition ${
                              cardPreset === preset.id
                                ? 'bg-indigo-600 text-white border-indigo-600'
                                : darkMode
                                ? 'bg-slate-800 text-slate-300 border-slate-700 hover:bg-slate-700'
                                : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                            }`}
                          >
                            {preset.label}
                          </button>
                        ))}
                      </div>
                    )}

                    <div className={`grid grid-cols-1 ${printType === 'id_card' && cardPreset !== 'pan' ? 'sm:grid-cols-2' : ''} gap-3`}>
                      {/* Front Upload */}
                      <div className={`border-2 border-dashed rounded-2xl p-4 text-center ${uploadBoxCls}`}>
                        <label className="cursor-pointer block">
                          <Upload className="w-6 h-6 text-indigo-500 mx-auto mb-1.5" />
                          <div className="text-xs font-bold">
                            {cardPreset === 'pan' ? 'PAN Card (Single Side)' : 'Front Side'}
                          </div>
                          <div className="text-[11px] text-slate-400 truncate mt-0.5">
                            {frontFile ? frontFile.name : 'Tap to choose image'}
                          </div>
                          <input
                            type="file"
                            accept="image/*"
                            className="hidden"
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              e.target.value = '';
                              if (f) handleCardUpload('front', f);
                            }}
                          />
                        </label>
                        {frontImgObj && (
                          <div className="mt-2 flex flex-wrap items-center justify-center gap-1.5">
                            {frontOpts.detected && (
                              <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 font-semibold">
                                AI Cropped
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                setFrontOpts((o) => ({ ...o, rotate: (o.rotate + 90) % 360 }))
                              }
                              className="inline-flex items-center gap-1 text-xs px-2 py-1 rounded bg-white border border-slate-200 hover:bg-slate-100"
                            >
                              <RotateCw className="w-3 h-3" /> Rotate
                            </button>
                            <button
                              type="button"
                              onClick={() => setCropModalSide('front')}
                              className="inline-flex items-center gap-1 text-xs px-2 py-1 rounded bg-indigo-600 text-white font-semibold"
                            >
                              <Crop className="w-3 h-3" /> Perspective / Crop
                            </button>
                          </div>
                        )}
                      </div>

                      {/* Back Upload (hidden for single-side PAN card) */}
                      {printType === 'id_card' && cardPreset !== 'pan' && (
                        <div className={`border-2 border-dashed rounded-2xl p-4 text-center ${uploadBoxCls}`}>
                          <label className="cursor-pointer block">
                            <Upload className="w-6 h-6 text-indigo-500 mx-auto mb-1.5" />
                            <div className="text-xs font-bold">Back Side (Optional)</div>
                            <div className="text-[11px] text-slate-400 truncate mt-0.5">
                              {backFile ? backFile.name : 'Tap to choose image'}
                            </div>
                            <input
                              type="file"
                              accept="image/*"
                              className="hidden"
                              onChange={(e) => {
                                const f = e.target.files?.[0];
                                e.target.value = '';
                                if (f) handleCardUpload('back', f);
                              }}
                            />
                          </label>
                          {backImgObj && (
                            <div className="mt-2 flex flex-wrap items-center justify-center gap-1.5">
                              {backOpts.detected && (
                                <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 font-semibold">
                                  AI Cropped
                                </span>
                              )}
                              <button
                                type="button"
                                onClick={() =>
                                  setBackOpts((o) => ({ ...o, rotate: (o.rotate + 90) % 360 }))
                                }
                                className="inline-flex items-center gap-1 text-xs px-2 py-1 rounded bg-white border border-slate-200 hover:bg-slate-100"
                              >
                                <RotateCw className="w-3 h-3" /> Rotate
                              </button>
                              <button
                                type="button"
                                onClick={() => setCropModalSide('back')}
                                className="inline-flex items-center gap-1 text-xs px-2 py-1 rounded bg-indigo-600 text-white font-semibold"
                              >
                                <Crop className="w-3 h-3" /> Perspective / Crop
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Multi-Card Add-On Prompt */}
                    {(frontImgObj || backImgObj) && (
                      <div className={`p-3 rounded-xl border flex flex-wrap items-center justify-between gap-2 text-xs ${darkMode ? 'bg-[#00A884]/10 border-[#00A884]/40' : 'bg-emerald-50 border-emerald-200'}`}>
                        <div>
                          <div className="font-bold">{t.addMoreAsk}</div>
                          {savedSheets.length > 0 && (
                            <div className="text-[11px] text-emerald-600 font-semibold">
                              {savedSheets.length} {t.sheetLabel}(s) added • Now editing Sheet #{savedSheets.length + 1}
                            </div>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={handleAddAnotherSheet}
                          className="px-3.5 py-2 rounded-xl bg-[#25D366] hover:bg-[#1ebe5d] text-slate-950 font-extrabold text-xs shadow-sm"
                        >
                          {t.addMoreBtn}
                        </button>
                      </div>
                    )}

                    {/* Smart A4 Layout & Brightness/Contrast Controls */}
                    {printType === 'id_card' && (frontImgObj || backImgObj) && (
                      <div className="space-y-3 pt-2 border-t border-slate-100 text-xs">
                        <div className="flex flex-wrap items-center gap-3">
                          <button
                            type="button"
                            onClick={() => setLayout(layout === 'stacked' ? 'side_by_side' : 'stacked')}
                            className="px-3 py-1.5 rounded-lg bg-slate-100 text-slate-800 hover:bg-slate-200 font-semibold"
                          >
                            Layout: {layout === 'stacked' ? 'Top & Bottom' : 'Side by Side'}
                          </button>
                          <label className="inline-flex items-center gap-1.5 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={enhanceScan}
                              onChange={(e) => setEnhanceScan(e.target.checked)}
                              className="accent-indigo-600"
                            />
                            <Sparkles className="w-3.5 h-3.5 text-indigo-500" /> AI Clarity Boost
                          </label>
                        </div>

                        <div className="grid grid-cols-2 gap-3">
                          <label className="block">
                            <span className="text-[11px] text-slate-500">Brightness ({brightness}%)</span>
                            <input
                              type="range"
                              min="70"
                              max="140"
                              value={brightness}
                              onChange={(e) => setBrightness(Number(e.target.value))}
                              className="w-full accent-indigo-600"
                            />
                          </label>
                          <label className="block">
                            <span className="text-[11px] text-slate-500">Contrast ({contrast}%)</span>
                            <input
                              type="range"
                              min="70"
                              max="150"
                              value={contrast}
                              onChange={(e) => setContrast(Number(e.target.value))}
                              className="w-full accent-indigo-600"
                            />
                          </label>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </section>

              {/* Print Options & Customer Info */}
              <section className={`rounded-2xl border p-5 space-y-4 ${cardCls}`}>
                <h3 className={`font-bold ${headingCls}`}>{t.printSettings}</h3>

                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setColorMode('bw')}
                    className={`p-3 rounded-xl border-2 text-left transition ${
                      colorMode === 'bw' ? optionActiveCls : optionIdleCls
                    }`}
                  >
                    <div className="font-bold text-sm">{t.bwLabel}</div>
                    <div className={`text-xs ${subTextCls}`}>
                      ₹{printType === 'id_card' ? shop?.pricing?.idCardSheetBw : shop?.pricing?.bwPerPage} /{' '}
                      {printType === 'id_card' ? 'A4 sheet' : 'page'}
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => setColorMode('color')}
                    className={`p-3 rounded-xl border-2 text-left transition ${
                      colorMode === 'color' ? optionActiveCls : optionIdleCls
                    }`}
                  >
                    <div className="font-bold text-sm">{t.colorLabel}</div>
                    <div className={`text-xs ${subTextCls}`}>
                      ₹{printType === 'id_card' ? shop?.pricing?.idCardSheetColor : shop?.pricing?.colorPerPage} /{' '}
                      {printType === 'id_card' ? 'A4 sheet' : 'page'}
                    </div>
                  </button>
                </div>

                {/* Copies & Add-ons */}
                <div className="flex flex-wrap items-center justify-between gap-4 pt-2">
                  <div className="flex items-center gap-3">
                    <span className={`text-sm font-semibold ${headingCls}`}>{t.copies}:</span>
                    <div className={`flex items-center border rounded-lg overflow-hidden ${darkMode ? 'border-slate-700' : 'border-slate-300'}`}>
                      <button
                        type="button"
                        onClick={() => setCopies((c) => Math.max(1, c - 1))}
                        className={`px-3 py-1 font-bold ${darkMode ? 'bg-slate-800 hover:bg-slate-700 text-slate-100' : 'bg-slate-100 hover:bg-slate-200'}`}
                      >
                        -
                      </button>
                      <span className="px-4 py-1 font-bold text-sm">{copies}</span>
                      <button
                        type="button"
                        onClick={() => setCopies((c) => Math.min(100, c + 1))}
                        className={`px-3 py-1 font-bold ${darkMode ? 'bg-slate-800 hover:bg-slate-700 text-slate-100' : 'bg-slate-100 hover:bg-slate-200'}`}
                      >
                        +
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-3 text-xs">
                    {shop?.features?.enableLamination && (
                      <label className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border cursor-pointer ${darkMode ? 'border-slate-700 bg-slate-800/60 hover:bg-slate-800 text-slate-200' : 'border-slate-200 hover:bg-slate-50'}`}>
                        <input
                          type="checkbox"
                          checked={lamination}
                          onChange={(e) => setLamination(e.target.checked)}
                          className="accent-indigo-600"
                        />
                        Lamination (+₹{shop.pricing.laminationFee})
                      </label>
                    )}
                    {shop?.features?.enableBinding && printType === 'pdf' && (
                      <label className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border cursor-pointer ${darkMode ? 'border-slate-700 bg-slate-800/60 hover:bg-slate-800 text-slate-200' : 'border-slate-200 hover:bg-slate-50'}`}>
                        <input
                          type="checkbox"
                          checked={binding}
                          onChange={(e) => setBinding(e.target.checked)}
                          className="accent-indigo-600"
                        />
                        Spiral Binding (+₹{shop.pricing.spiralBindingFee})
                      </label>
                    )}
                    {shop?.features?.enableUrgentQueue && (
                      <label className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border cursor-pointer ${darkMode ? 'border-amber-700/60 bg-amber-950/40 text-amber-300' : 'border-amber-200 bg-amber-50/50'}`}>
                        <input
                          type="checkbox"
                          checked={urgent}
                          onChange={(e) => setUrgent(e.target.checked)}
                          className="accent-amber-600"
                        />
                        Urgent Priority (+₹{shop.pricing.urgentPriorityFee})
                      </label>
                    )}
                  </div>
                </div>

                {/* Customer Details */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
                  <input
                    type="text"
                    placeholder="Your Name (e.g. Rahul)"
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    className={`px-3.5 py-2.5 rounded-xl border text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 ${inputCls}`}
                  />
                  <input
                    type="tel"
                    placeholder={`Phone ${shop?.features?.requireCustomerPhone ? '(Required)' : '(Optional)'}`}
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                    className={`px-3.5 py-2.5 rounded-xl border text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 ${inputCls}`}
                  />
                </div>
                <input
                  type="text"
                  placeholder="Special note for shopkeeper (optional)"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className={`w-full px-3.5 py-2 rounded-xl border text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 ${inputCls}`}
                />
              </section>
            </div>

            {/* Right Column: Live A4 Preview & Payment */}
            <div className="lg:col-span-5 space-y-6">
              {/* Live A4 Preview */}
              <section className={`rounded-2xl border p-5 ${cardCls}`}>
                <div className="flex items-center justify-between mb-3">
                  <h3 className={`font-bold ${headingCls}`}>{t.previewTitle}</h3>
                  <span
                    className={`text-[11px] px-2 py-0.5 rounded font-semibold ${
                      darkMode ? 'bg-slate-800 text-slate-300' : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    A4 (210×297mm)
                  </span>
                </div>

                <div className={`rounded-xl p-4 flex items-center justify-center min-h-[280px] ${previewBgCls}`}>
                  {printType === 'pdf' ? (
                    pdfPreviewUrl ? (
                      <div className="flex flex-col items-center gap-3 w-full">
                        <div className="bg-white shadow-md rounded overflow-hidden max-w-[230px] border border-slate-200">
                          <img
                            src={pdfPreviewUrl}
                            alt="PDF Preview"
                            className={`w-full h-auto ${colorMode === 'bw' ? 'grayscale' : ''}`}
                          />
                          <div className="text-[11px] text-center py-1.5 px-2 bg-slate-50 text-slate-600 font-semibold flex items-center justify-center gap-1.5">
                            <span>Page {pdfPreviewPage} of {pageCount}</span>
                            {!parsedRange.pages.has(pdfPreviewPage) && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-rose-100 text-rose-700">
                                Skipped
                              </span>
                            )}
                          </div>
                        </div>
                        {pageCount > 1 && (
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              disabled={pdfPreviewPage <= 1}
                              onClick={() => handleChangePdfPage(pdfPreviewPage - 1)}
                              className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border text-xs font-bold disabled:opacity-40 ${darkMode ? 'border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700' : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-100'}`}
                            >
                              <ChevronLeft className="w-3.5 h-3.5" /> Back
                            </button>
                            <button
                              type="button"
                              disabled={pdfPreviewPage >= pageCount}
                              onClick={() => handleChangePdfPage(pdfPreviewPage + 1)}
                              className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border text-xs font-bold disabled:opacity-40 ${darkMode ? 'border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700' : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-100'}`}
                            >
                              Next <ChevronRight className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="text-center text-slate-400 text-sm">
                        <FileText className="w-10 h-10 mx-auto mb-2 opacity-40" />
                        Upload a PDF to preview
                      </div>
                    )
                  ) : (composedA4.dataUrl || savedSheets.length > 0) ? (
                    <div className="flex flex-col items-center gap-3 w-full">
                      {(() => {
                        const allPreviews = [
                          ...savedSheets.map((s, idx) => ({
                            label: `Sheet ${idx + 1} (${s.cardPreset.toUpperCase()})`,
                            url: s.composedA4?.dataUrl,
                          })),
                          ...(composedA4.dataUrl
                            ? [{ label: `Sheet ${savedSheets.length + 1} (Current)`, url: composedA4.dataUrl }]
                            : []),
                        ];
                        const safeIdx = Math.min(previewSheetIdx, Math.max(0, allPreviews.length - 1));
                        const activeItem = allPreviews[safeIdx];
                        return (
                          <>
                            <div className="bg-white shadow-lg rounded overflow-hidden max-w-[240px] border border-slate-200">
                              <img src={activeItem?.url} alt="A4 Composed Preview" className="w-full h-auto" />
                              {allPreviews.length > 1 && (
                                <div className="text-[11px] text-center py-1 bg-slate-50 text-slate-700 font-bold">
                                  {activeItem?.label} ({safeIdx + 1} of {allPreviews.length})
                                </div>
                              )}
                            </div>
                            {allPreviews.length > 1 && (
                              <div className="flex flex-wrap justify-center gap-1.5">
                                {allPreviews.map((p, idx) => (
                                  <button
                                    key={idx}
                                    type="button"
                                    onClick={() => setPreviewSheetIdx(idx)}
                                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border ${
                                      safeIdx === idx
                                        ? 'bg-[#075E54] text-white border-[#075E54]'
                                        : 'bg-white text-slate-700 border-slate-300'
                                    }`}
                                  >
                                    Sheet {idx + 1}
                                  </button>
                                ))}
                              </div>
                            )}
                          </>
                        );
                      })()}
                    </div>
                  ) : (
                    <div className="text-center text-slate-400 text-sm">
                      <CreditCard className="w-10 h-10 mx-auto mb-2 opacity-40" />
                      Upload ID card to see exact Aadhaar-size A4 preview
                    </div>
                  )}
                </div>
              </section>

              {/* Coupon & Payment */}
              <section className={`rounded-2xl border p-5 space-y-4 ${cardCls}`}>
                {shop?.features?.allowCoupons && (
                  <div>
                    <div className="flex gap-2">
                      <div className="relative flex-1">
                        <Tag className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                        <input
                          type="text"
                          placeholder="Coupon code (try WELCOME10)"
                          value={couponCode}
                          onChange={(e) => setCouponCode(e.target.value)}
                          className={`w-full pl-9 pr-3 py-2 rounded-xl border text-sm uppercase ${inputCls}`}
                        />
                      </div>
                      <button
                        type="button"
                        onClick={handleApplyCoupon}
                        className={`px-4 py-2 rounded-xl text-xs font-semibold ${
                          darkMode ? 'bg-indigo-600 hover:bg-indigo-700 text-white' : 'bg-slate-900 text-white hover:bg-slate-800'
                        }`}
                      >
                        Apply
                      </button>
                    </div>
                    {couponError && <p className="text-xs text-rose-500 mt-1">{couponError}</p>}
                    {appliedCoupon && (
                      <p className="text-xs text-emerald-500 font-semibold mt-1">
                        Coupon {appliedCoupon.code} applied! Saved ₹{appliedCoupon.discountAmount}
                      </p>
                    )}
                  </div>
                )}

                <div>
                  <div className="flex items-center justify-between mb-2">
                    <h3 className={`font-bold text-sm ${headingCls}`}>{t.paymentTitle}</h3>
                    <Link to="/payment-info" className="text-xs text-indigo-500 hover:underline">
                      Payment Info
                    </Link>
                  </div>

                  <div className="space-y-2">
                    <label
                      className={`flex items-center justify-between p-3 rounded-xl border-2 cursor-pointer ${
                        paymentMethod === 'cash' ? optionActiveCls : optionIdleCls
                      }`}
                    >
                      <div className="flex items-center gap-2.5">
                        <input
                          type="radio"
                          name="paymentMethod"
                          value="cash"
                          checked={paymentMethod === 'cash'}
                          onChange={() => setPaymentMethod('cash')}
                          className="accent-indigo-600"
                        />
                        <Banknote className="w-5 h-5 text-emerald-500" />
                        <span className="text-sm font-semibold">{t.cashPay}</span>
                      </div>
                      <span className="text-xs font-bold text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded-full">
                        Active
                      </span>
                    </label>

                    <label
                      className={`flex items-center justify-between p-3 rounded-xl border-2 ${
                        shop?.paymentGateway?.onlineEnabled
                          ? `${paymentMethod === 'online' ? optionActiveCls : optionIdleCls} cursor-pointer`
                          : darkMode
                          ? 'border-slate-800 bg-slate-800/40 text-slate-400 cursor-not-allowed'
                          : 'border-slate-200 bg-slate-50 opacity-70 cursor-not-allowed'
                      }`}
                    >
                      <div className="flex items-center gap-2.5">
                        <input
                          type="radio"
                          name="paymentMethod"
                          value="online"
                          disabled={!shop?.paymentGateway?.onlineEnabled}
                          checked={paymentMethod === 'online'}
                          onChange={() => setPaymentMethod('online')}
                          className="accent-indigo-600"
                        />
                        <Smartphone className="w-5 h-5 text-indigo-500" />
                        <span className="text-sm font-semibold">
                          {shop?.paymentGateway?.onlineEnabled ? 'Online Pay (UPI / QR)' : t.onlinePay}
                        </span>
                      </div>
                      {shop?.paymentGateway?.onlineEnabled ? (
                        <span className="text-xs font-bold text-indigo-700 bg-indigo-100 px-2 py-0.5 rounded-full">
                          Instant
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700 bg-amber-100 px-2 py-0.5 rounded-full">
                          <Lock className="w-3 h-3" /> {t.comingSoon}
                        </span>
                      )}
                    </label>
                  </div>
                </div>

                {/* Price Breakdown */}
                <div className={`border-t pt-3 space-y-1.5 text-sm ${darkMode ? 'border-slate-800' : 'border-slate-100'}`}>
                  <div className={`flex justify-between ${subTextCls}`}>
                    <span>Subtotal</span>
                    <span>₹{subtotal}</span>
                  </div>
                  {discount > 0 && (
                    <div className="flex justify-between text-emerald-500">
                      <span>Coupon Discount</span>
                      <span>-₹{discount}</span>
                    </div>
                  )}
                  {bulkDiscount > 0 && (
                    <div className="flex justify-between text-emerald-500">
                      <span>Bulk Print Discount ({shop?.pricing?.bulkDiscountPercent}% off)</span>
                      <span>-₹{bulkDiscount}</span>
                    </div>
                  )}
                  <div className={`flex justify-between text-lg font-extrabold pt-1 ${headingCls}`}>
                    <span>Total Payable</span>
                    <span>₹{finalTotal}</span>
                  </div>
                </div>

                {submitError && (
                  <div className="p-3 rounded-xl bg-rose-50 text-rose-700 text-xs font-medium">
                    {submitError}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full py-3.5 rounded-xl text-white font-bold text-sm shadow-lg hover:opacity-95 transition disabled:opacity-60 flex items-center justify-center gap-2 bg-[#075E54]"
                >
                  <Printer className="w-4 h-4" />
                  {submitting ? t.submitting : `${t.sendPrintBtn} • ₹${finalTotal}`}
                </button>

                <p className="text-[11px] text-slate-400 flex items-center justify-center gap-1.5 text-center">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                  {shop?.theme?.footerNote}
                </p>
              </section>
            </div>
          </form>

          {/* Optional Google AdSense Slot */}
          {shop?.adsense?.enabled && shop?.adsense?.publisherId && (
            <div className="mt-8 p-4 rounded-2xl border border-dashed border-slate-300 bg-white/70 text-center text-xs text-slate-400">
              Sponsored Ad Space ({shop.adsense.publisherId})
            </div>
          )}
        </main>
      )}
      <SiteFooter shop={shop} dark={darkMode} />

      {aiAnalyzing && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white text-slate-900 rounded-2xl p-6 max-w-xs w-full text-center space-y-3 shadow-2xl">
            <Loader2 className="w-8 h-8 text-indigo-600 animate-spin mx-auto" />
            <div className="font-bold text-sm">AI Auto-Cropping...</div>
            <p className="text-xs text-slate-500">Opening crop preview popup in a moment</p>
          </div>
        </div>
      )}

      {cropModalSide && (cropModalSide === 'front' ? frontImgObj : backImgObj) && (
        <InteractiveCropModal
          img={cropModalSide === 'front' ? frontImgObj : backImgObj}
          rawImg={cropModalSide === 'front' ? rawFrontImgObj : rawBackImgObj}
          initialCrop={(cropModalSide === 'front' ? frontOpts : backOpts).crop}
          initialQuad={(cropModalSide === 'front' ? frontOpts : backOpts).quad}
          onUseOriginal={() => {
            const raw = cropModalSide === 'front' ? rawFrontImgObj : rawBackImgObj;
            if (!raw) return null;
            const setterImg = cropModalSide === 'front' ? setFrontImgObj : setBackImgObj;
            const setterOpts = cropModalSide === 'front' ? setFrontOpts : setBackOpts;
            const fullBounds = { x: 0, y: 0, w: raw.width, h: raw.height, quad: null, detected: false };
            setterImg(raw);
            setterOpts((o) => ({ ...o, crop: fullBounds, quad: null, rotate: 0 }));
            return fullBounds;
          }}
          onResetAi={() => {
            const imgRef = cropModalSide === 'front' ? frontImgObj : backImgObj;
            return autoDetectCardBounds(imgRef, { side: cropModalSide, cardPreset });
          }}
          onApply={(newCrop) => {
            const setter = cropModalSide === 'front' ? setFrontOpts : setBackOpts;
            setter((o) => ({
              ...o,
              crop: newCrop,
              quad: newCrop.quad || null,
            }));
            setCropModalSide(null);
          }}
          onClose={() => setCropModalSide(null)}
        />
      )}
    </div>
  );
}
