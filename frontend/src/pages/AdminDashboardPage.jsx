import React, { useEffect, useState, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { io } from 'socket.io-client';
import {
  LayoutDashboard,
  BarChart3,
  Palette,
  Printer,
  CreditCard,
  IndianRupee,
  CheckCircle,
  XCircle,
  Eye,
  Trash2,
  Power,
  QrCode,
  Download,
  LogOut,
  RefreshCw,
  Shield,
  Tag,
  Bell,
  FileSpreadsheet,
  ExternalLink,
  HardDrive,
  Database,
  AlertTriangle,
  Send,
  User,
  Lock,
  EyeOff,
  Crop,
} from 'lucide-react';
import { QRCodeCanvas } from 'qrcode.react';
import InteractiveCropModal from '../components/InteractiveCropModal';
import { autoDetectCardBounds, composeA4Sheet } from '../utils/cardProcessor';
import { api, API_BASE, resolveFileUrl } from '../utils/api';

function playNotificationBeep() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    gain.gain.setValueAtTime(0.15, ctx.currentTime);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.18);
  } catch (_) {}
}

export default function AdminDashboardPage() {
  const [token, setToken] = useState(localStorage.getItem('qrprint_admin_token') || '');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loginError, setLoginError] = useState('');

  const [activeTab, setActiveTab] = useState('dashboard');
  const [settings, setSettings] = useState(null);
  const [jobs, setJobs] = useState([]);
  const [analytics, setAnalytics] = useState(null);
  const [coupons, setCoupons] = useState([]);
  const [auditLogs, setAuditLogs] = useState([]);
  const [storageStats, setStorageStats] = useState(null);
  const [previewImgError, setPreviewImgError] = useState(false);
  const [adminCropTarget, setAdminCropTarget] = useState(null); // { img, sideIdx, fileRole }
  const [savingCrop, setSavingCrop] = useState(false);
  const [qrData, setQrData] = useState(null);
  const [previewJob, setPreviewJob] = useState(null);
  const [statusFilter, setStatusFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('token') || '';
  });
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState('');
  const [newCoupon, setNewCoupon] = useState({ code: '', discountPercent: 10, maxDiscount: 50, minOrderAmount: 20 });
  const [newPassword, setNewPassword] = useState('');
  const [customPrinterName, setCustomPrinterName] = useState('');

  const resolvePrinterForJob = (job) => {
    const p = settings?.printer;
    if (!p) return 'Default System Printer';
    if (job.colorMode === 'color') return p.colorPrinter || p.selectedPrinter;
    return p.bwPrinter || p.selectedPrinter;
  };

  const showToast = (msg) => {
    setToast(msg);
    setTimeout(() => setToast(''), 3000);
  };

  const loadAllData = useCallback(async () => {
    if (!token) return;
    try {
      const [sRes, jRes, aRes, cRes, lRes, qRes, stRes] = await Promise.all([
        api.get('/admin/settings'),
        api.get('/admin/jobs', { params: { status: statusFilter, search: searchQuery } }),
        api.get('/admin/analytics'),
        api.get('/admin/coupons'),
        api.get('/admin/audit-logs'),
        api.get('/public/qr', { params: { baseUrl: window.location.origin } }),
        api.get('/admin/storage-stats'),
      ]);
      setSettings(sRes.data);
      if (sRes.data?.shopName) {
        document.title = `Admin • ${sRes.data.shopName}`;
      }
      setJobs(jRes.data);
      setAnalytics(aRes.data);
      setCoupons(cRes.data);
      setAuditLogs(lRes.data);
      setQrData(qRes.data);
      setStorageStats(stRes.data);
    } catch (err) {
      if (err.response?.status === 401) {
        localStorage.removeItem('qrprint_admin_token');
        setToken('');
      }
    }
  }, [token, statusFilter, searchQuery]);

  useEffect(() => {
    loadAllData();
  }, [loadAllData]);

  // Real-time Socket.io + silent background sync for incoming print jobs & Telegram updates
  useEffect(() => {
    if (!token) return;
    const socket = io(API_BASE, { transports: ['websocket', 'polling'] });
    const joinRoom = () => socket.emit('join_admin');
    joinRoom();
    socket.on('connect', joinRoom);

    socket.on('new_print_job', (job) => {
      playNotificationBeep();
      showToast(`New Print Request: ${job.tokenNumber} (${job.customerName})`);
      setJobs((prev) => (prev.some((j) => j._id === job._id) ? prev : [job, ...prev]));
      api.get('/admin/analytics').then((r) => setAnalytics(r.data)).catch(() => {});
    });

    socket.on('job_updated', (job) => {
      setJobs((prev) => {
        const exists = prev.some((j) => j._id === job._id);
        return exists ? prev.map((j) => (j._id === job._id ? job : j)) : [job, ...prev];
      });
      setPreviewJob((prev) => (prev && prev._id === job._id ? job : prev));
      api.get('/admin/analytics').then((r) => setAnalytics(r.data)).catch(() => {});
    });

    socket.on('job_deleted', ({ _id }) => {
      setJobs((prev) => prev.filter((j) => j._id !== _id));
      setPreviewJob((prev) => (prev && prev._id === _id ? null : prev));
      api.get('/admin/analytics').then((r) => setAnalytics(r.data)).catch(() => {});
    });

    socket.on('payment_verified', (job) => {
      playNotificationBeep();
      showToast(`FamPay Verified: ${job.tokenNumber} (₹${job.totalAmount})`);
      setJobs((prev) => prev.map((j) => (j._id === job._id ? job : j)));
    });

    const silentSync = async () => {
      try {
        const [jRes, aRes] = await Promise.all([
          api.get('/admin/jobs', { params: { status: statusFilter, search: searchQuery } }),
          api.get('/admin/analytics'),
        ]);
        setJobs(jRes.data);
        setAnalytics(aRes.data);
      } catch (_) {}
    };

    const intervalId = setInterval(silentSync, 8000);
    const onFocus = () => silentSync();
    window.addEventListener('focus', onFocus);

    return () => {
      clearInterval(intervalId);
      window.removeEventListener('focus', onFocus);
      socket.disconnect();
    };
  }, [token, statusFilter, searchQuery]);

  const handleLogin = async (e) => {
    e.preventDefault();
    setLoginError('');
    try {
      const { data } = await api.post('/admin/login', { username, password });
      localStorage.setItem('qrprint_admin_token', data.token);
      setToken(data.token);
    } catch (err) {
      setLoginError(err.response?.data?.error || 'Login failed');
    }
  };

  const handleLogout = () => {
    localStorage.removeItem('qrprint_admin_token');
    setToken('');
  };

  const saveSettings = async (updatedFields = {}) => {
    setSaving(true);
    try {
      const payload = { ...settings, ...updatedFields };
      if (newPassword.trim().length >= 6) {
        payload.newPassword = newPassword.trim();
      }
      const { data } = await api.put('/admin/settings', payload);
      setSettings(data);
      if (data?.shopName) {
        document.title = `Admin • ${data.shopName}`;
      }
      setNewPassword('');
      showToast('Settings saved successfully!');
    } catch (err) {
      showToast('Failed to save settings');
    } finally {
      setSaving(false);
    }
  };

  const getJobFileProxyUrl = (job, fileIdx = 0) => {
    return `${API_BASE}/api/public/jobs/${job._id}/file/${fileIdx}`;
  };

  const triggerBrowserPrint = (job) => {
    const composedIdx = job.files?.findIndex((f) => f.role === 'a4_composed') ?? -1;
    const targetIdx = composedIdx >= 0 ? composedIdx : 0;
    const targetFile = job.files?.[targetIdx];
    if (!targetFile) return;

    const fullUrl = getJobFileProxyUrl(job, targetIdx);

    if (targetFile.mimeType?.includes('pdf') || targetFile.url?.toLowerCase().endsWith('.pdf')) {
      const win = window.open(fullUrl, '_blank');
      if (win) win.focus();
      return;
    }

    const printWin = window.open('', '_blank', 'width=800,height=900');
    if (printWin) {
      printWin.document.write(`
        <html>
          <head><title>Print ${job.tokenNumber}</title>
          <style>@page { size: A4; margin: 0; } body { margin: 0; display: flex; justify-content: center; } img { width: 100%; max-width: 210mm; height: auto; }</style>
          </head>
          <body>
            <img src="${fullUrl}" onload="window.print();" />
          </body>
        </html>
      `);
      printWin.document.close();
    }
  };

  const handleApproveJob = async (job) => {
    try {
      const targetPrinter = resolvePrinterForJob(job);
      const { data } = await api.patch(`/admin/jobs/${job._id}/approve`, {
        printerName: targetPrinter,
      });
      setJobs((prev) => prev.map((j) => (j._id === job._id ? data : j)));
      showToast(`Approved ${job.tokenNumber} -> ${data.printerUsed}`);
      if (settings?.printer?.autoPrintOnApprove && !data.bridgeConnected && !settings?.printer?.bridgeConnected) {
        triggerBrowserPrint(job);
      }
    } catch (err) {
      showToast('Failed to approve job');
    }
  };

  const handleCompleteJob = async (job) => {
    const { data } = await api.patch(`/admin/jobs/${job._id}/complete`);
    setJobs((prev) => prev.map((j) => (j._id === job._id ? data : j)));
    loadAllData();
    showToast(`Completed & Paid: ${job.tokenNumber}`);
  };

  const handleRejectJob = async (job) => {
    const reason = window.prompt('Reason for rejection:', 'Unclear document / Wrong file');
    if (reason === null) return;
    const { data } = await api.patch(`/admin/jobs/${job._id}/reject`, { reason });
    setJobs((prev) => prev.map((j) => (j._id === job._id ? data : j)));
    showToast(`Rejected ${job.tokenNumber}`);
  };

  const handleDeleteJob = async (id) => {
    if (!window.confirm('Delete this print job and its files?')) return;
    await api.delete(`/admin/jobs/${id}`);
    setJobs((prev) => prev.filter((j) => j._id !== id));
    showToast('Job deleted');
  };

  const exportCsv = () => {
    const headers = ['Token', 'Customer', 'Phone', 'Type', 'Color', 'Pages', 'Copies', 'Amount', 'Payment', 'Status', 'Date'];
    const rows = jobs.map((j) => [
      j.tokenNumber,
      j.customerName,
      j.customerPhone,
      j.printType,
      j.colorMode,
      j.pageCount,
      j.copies,
      j.totalAmount,
      `${j.paymentMethod}-${j.paymentStatus}`,
      j.status,
      new Date(j.createdAt).toLocaleString(),
    ]);
    const csv = [headers, ...rows].map((r) => r.map((v) => `"${v ?? ''}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `qrseprint-jobs-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
  };

  const downloadStyledQrPoster = () => {
    const qrCanvas = document.getElementById('shop-qr-canvas');
    if (!qrCanvas) return;

    const W = 1000;
    const H = 1360;
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const ctx = c.getContext('2d');

    const brand = settings?.theme?.primaryColor || '#4f46e5';

    // Background
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 0, W, H);

    // Top Gradient Header
    const grad = ctx.createLinearGradient(0, 0, W, 320);
    grad.addColorStop(0, brand);
    grad.addColorStop(1, '#0f172a');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.roundRect(40, 40, W - 80, H - 80, 48);
    ctx.fill();

    // Inner White Standee Card
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.roundRect(70, 250, W - 140, H - 390, 40);
    ctx.fill();

    // Header Shop Name & Tagline
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.font = 'bold 48px sans-serif';
    ctx.fillText(settings?.shopName || 'QR Se Print', W / 2, 130);
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.font = '600 24px sans-serif';
    ctx.fillText('SCAN QR  •  UPLOAD FILE  •  INSTANT PRINT', W / 2, 185);

    // "SCAN TO PRINT" Pill
    ctx.fillStyle = '#eef2ff';
    ctx.beginPath();
    ctx.roundRect(W / 2 - 180, 290, 360, 52, 26);
    ctx.fill();
    ctx.fillStyle = brand;
    ctx.font = 'bold 24px sans-serif';
    ctx.fillText('SCAN TO PRINT HERE', W / 2, 325);

    // Draw QR Code centered
    const qrSize = 540;
    const qrX = (W - qrSize) / 2;
    const qrY = 385;
    ctx.drawImage(qrCanvas, qrX, qrY, qrSize, qrSize);

    // Corner Accent Brackets around QR
    ctx.strokeStyle = brand;
    ctx.lineWidth = 10;
    ctx.lineCap = 'round';
    const bLen = 50;
    const pad = 18;
    // TL
    ctx.beginPath();
    ctx.moveTo(qrX - pad, qrY - pad + bLen);
    ctx.lineTo(qrX - pad, qrY - pad);
    ctx.lineTo(qrX - pad + bLen, qrY - pad);
    ctx.stroke();
    // TR
    ctx.beginPath();
    ctx.moveTo(qrX + qrSize + pad - bLen, qrY - pad);
    ctx.lineTo(qrX + qrSize + pad, qrY - pad);
    ctx.lineTo(qrX + qrSize + pad, qrY - pad + bLen);
    ctx.stroke();
    // BL
    ctx.beginPath();
    ctx.moveTo(qrX - pad, qrY + qrSize + pad - bLen);
    ctx.lineTo(qrX - pad, qrY + qrSize + pad);
    ctx.lineTo(qrX - pad + bLen, qrY + qrSize + pad);
    ctx.stroke();
    // BR
    ctx.beginPath();
    ctx.moveTo(qrX + qrSize + pad - bLen, qrY + qrSize + pad);
    ctx.lineTo(qrX + qrSize + pad, qrY + qrSize + pad);
    ctx.lineTo(qrX + qrSize + pad, qrY + qrSize + pad - bLen);
    ctx.stroke();

    // Steps Footer inside white card
    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 26px sans-serif';
    ctx.fillText('Aadhaar / PAN Auto-Crop  •  PDF Documents', W / 2, 1005);
    ctx.fillStyle = '#64748b';
    ctx.font = '600 22px sans-serif';
    ctx.fillText(`Shop Code: ${qrData?.shopCode || 'QRPRINT01'}   |   ${settings?.phone || ''}`, W / 2, 1055);
    ctx.fillText(settings?.address || '', W / 2, 1095);

    // Bottom Credit Bar
    ctx.fillStyle = 'rgba(255,255,255,0.8)';
    ctx.font = '600 20px sans-serif';
    ctx.fillText(qrData?.targetUrl || '', W / 2, H - 78);

    const a = document.createElement('a');
    a.href = c.toDataURL('image/png');
    a.download = `shop-qr-standee-${qrData?.shopCode || 'QRPRINT01'}.png`;
    a.click();
  };

  if (!token) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-slate-950 via-indigo-950 to-slate-900 flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-white/95 backdrop-blur rounded-3xl p-7 sm:p-9 shadow-2xl border border-white/20 space-y-6">
          <div className="text-center space-y-2">
            <div className="w-14 h-14 rounded-2xl bg-gradient-to-tr from-indigo-600 to-cyan-500 text-white flex items-center justify-center mx-auto shadow-lg shadow-indigo-500/30">
              <Printer className="w-7 h-7" />
            </div>
            <h1 className="font-extrabold text-2xl text-slate-900 tracking-tight">Admin Portal</h1>
            <p className="text-xs text-slate-500">Sign in to manage print queue, pricing &amp; shop settings</p>
          </div>

          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="block text-xs font-bold text-slate-600 mb-1.5">Username</label>
              <div className="relative">
                <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
                <input
                  type="text"
                  required
                  autoComplete="username"
                  placeholder="Enter admin username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 bg-white"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-600 mb-1.5">Password</label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  autoComplete="current-password"
                  placeholder="Enter your password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full pl-10 pr-10 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 bg-white"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute right-3 top-2.5 text-slate-400 hover:text-slate-600"
                  aria-label="Toggle password visibility"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {loginError && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-600 text-center">
                {loginError}
              </div>
            )}

            <button
              type="submit"
              className="w-full py-3 rounded-xl bg-gradient-to-r from-indigo-600 to-indigo-700 hover:from-indigo-700 hover:to-indigo-800 text-white font-bold text-sm shadow-lg shadow-indigo-500/25 transition"
            >
              Sign In to Dashboard
            </button>
          </form>

          <div className="pt-2 border-t border-slate-100 text-center">
            <Link to="/" className="text-xs font-semibold text-slate-500 hover:text-indigo-600 transition">
              ← Back to Customer Print Page
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const tabs = [
    { id: 'dashboard', label: 'Dashboard & Queue', icon: LayoutDashboard },
    { id: 'analytics', label: 'Analytics', icon: BarChart3 },
    { id: 'pricing', label: 'Pricing & Coupons', icon: IndianRupee },
    { id: 'customize', label: 'Frontend Design', icon: Palette },
    { id: 'printer', label: 'Printer & Shop QR', icon: Printer },
    { id: 'storage', label: 'Storage & DB Clean', icon: HardDrive },
    { id: 'payment', label: 'Payment & Security', icon: CreditCard },
  ];

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900 flex flex-col">
      {/* Toast */}
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 bg-slate-900 text-white px-4 py-3 rounded-xl shadow-xl text-sm font-semibold flex items-center gap-2">
          <Bell className="w-4 h-4 text-amber-400" />
          {toast}
        </div>
      )}

      {/* Top Admin Bar */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-indigo-600 text-white flex items-center justify-center">
              <Printer className="w-5 h-5" />
            </div>
            <div>
              <h1 className="font-extrabold text-base sm:text-lg leading-tight">
                {settings?.shopName || 'Admin Panel'}
              </h1>
              <p className="text-[11px] text-slate-500">
                Printer: <span className="font-semibold text-slate-700">{settings?.printer?.selectedPrinter}</span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* Shop Open/Close Instant Toggle */}
            <button
              onClick={() => saveSettings({ isOpen: !settings?.isOpen })}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition ${
                settings?.isOpen
                  ? 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200'
                  : 'bg-rose-100 text-rose-800 hover:bg-rose-200'
              }`}
            >
              <Power className="w-3.5 h-3.5" />
              {settings?.isOpen ? 'Shop OPEN' : 'Shop CLOSED'}
            </button>

            <Link
              to="/"
              target="_blank"
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-semibold hover:bg-slate-50"
            >
              <ExternalLink className="w-3.5 h-3.5" /> Customer View
            </Link>

            <button
              onClick={loadAllData}
              className="p-2 rounded-xl border border-slate-200 hover:bg-slate-50"
              title="Refresh"
            >
              <RefreshCw className="w-4 h-4" />
            </button>

            <button
              onClick={handleLogout}
              className="p-2 rounded-xl border border-slate-200 text-rose-600 hover:bg-rose-50"
              title="Logout"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="max-w-7xl mx-auto px-4 flex gap-1 overflow-x-auto pb-2">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                onClick={() => {
                  setActiveTab(tab.id);
                  if (tab.id === 'analytics') {
                    api.get('/admin/analytics').then((r) => setAnalytics(r.data)).catch(() => {});
                  }
                }}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold whitespace-nowrap transition ${
                  activeTab === tab.id
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <Icon className="w-4 h-4" />
                {tab.label}
              </button>
            );
          })}
        </div>
      </header>

      <main className="max-w-7xl w-full mx-auto px-4 py-6 flex-1">
        {settings && !settings.isOpen && (
          <div className="mb-4 p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs sm:text-sm font-bold flex flex-wrap items-center justify-between gap-2">
            <span>Shop is currently CLOSED — Customers cannot submit or confirm any print requests.</span>
            <button
              onClick={() => saveSettings({ isOpen: true })}
              className="px-3 py-1.5 rounded-xl bg-emerald-600 text-white text-xs font-bold"
            >
              Re-Open Shop Now
            </button>
          </div>
        )}
        {/* TAB 1: DASHBOARD & PRINT QUEUE */}
        {activeTab === 'dashboard' && (
          <div className="space-y-6">
            {/* KPI Cards */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-sm">
                <p className="text-xs font-semibold text-slate-500">Today's Printouts</p>
                <p className="text-2xl sm:text-3xl font-extrabold text-slate-900 mt-1">
                  {analytics?.todayPrintPages ?? 0} <span className="text-xs font-medium text-slate-400">pages</span>
                </p>
                <p className="text-[11px] text-slate-400 mt-1">{analytics?.todayJobsCount ?? 0} jobs today</p>
              </div>
              <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-sm">
                <p className="text-xs font-semibold text-slate-500">Today's Income (Collected)</p>
                <p className="text-2xl sm:text-3xl font-extrabold text-emerald-600 mt-1">
                  ₹{analytics?.todayIncome ?? 0}
                </p>
                <p className="text-[11px] text-slate-400 mt-1">
                  Projected: ₹{analytics?.todayProjectedIncome ?? 0}
                </p>
              </div>
              <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-sm">
                <p className="text-xs font-semibold text-slate-500">Pending Approvals</p>
                <p className="text-2xl sm:text-3xl font-extrabold text-amber-600 mt-1">
                  {analytics?.pendingCount ?? 0}
                </p>
                <p className="text-[11px] text-slate-400 mt-1">Waiting in queue</p>
              </div>
              <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-sm">
                <p className="text-xs font-semibold text-slate-500">B&W / Color Rate</p>
                <p className="text-xl sm:text-2xl font-extrabold text-indigo-600 mt-1">
                  ₹{settings?.pricing?.bwPerPage ?? 10} / ₹{settings?.pricing?.colorPerPage ?? 20}
                </p>
                <p className="text-[11px] text-slate-400 mt-1">Per page (customizable)</p>
              </div>
            </div>

            {/* Print Queue Table */}
            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
              <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                <h2 className="font-bold text-slate-900">Incoming Print Requests</h2>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    placeholder="Search token / name..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs"
                  />
                  <select
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value)}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold"
                  >
                    <option value="all">All Status</option>
                    <option value="pending">Pending</option>
                    <option value="approved">Approved</option>
                    <option value="completed">Completed</option>
                    <option value="rejected">Rejected</option>
                  </select>
                  <button
                    onClick={exportCsv}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" /> Export CSV
                  </button>
                </div>
              </div>

              {/* Mobile Card View for Easy Mobile Approval */}
              <div className="md:hidden divide-y divide-slate-100">
                {jobs.length === 0 ? (
                  <div className="p-8 text-center text-slate-400 text-xs">
                    No print requests yet.
                  </div>
                ) : (
                  jobs.map((job) => (
                    <div key={job._id} className="p-4 space-y-3">
                      <div className="flex items-center justify-between">
                        <div>
                          <span className="font-extrabold text-base text-indigo-700">{job.tokenNumber}</span>
                          {job.addOns?.urgent && (
                            <span className="ml-2 px-1.5 py-0.5 text-[10px] rounded bg-amber-100 text-amber-800 font-bold">
                              URGENT
                            </span>
                          )}
                          <div className="text-xs font-semibold text-slate-800 mt-0.5">
                            {job.customerName} {job.customerPhone ? `• ${job.customerPhone}` : ''}
                          </div>
                        </div>
                        <span
                          className={`px-2.5 py-1 rounded-full text-[10px] font-bold uppercase ${
                            job.status === 'pending'
                              ? 'bg-amber-100 text-amber-800'
                              : job.status === 'approved'
                              ? 'bg-blue-100 text-blue-800'
                              : job.status === 'completed'
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-rose-100 text-rose-800'
                          }`}
                        >
                          {job.status}
                        </span>
                      </div>

                      <div className="flex items-center justify-between text-xs bg-slate-50 p-2.5 rounded-xl">
                        <span>
                          <strong className="uppercase">{job.printType.replace('_', ' ')}</strong> •{' '}
                          {job.colorMode.toUpperCase()} ({job.copies}×{job.pageCount}pg)
                        </span>
                        <div className="text-right">
                          <span className="font-extrabold text-slate-900">₹{job.totalAmount}</span>
                          {job.paymentStatus === 'paid' && job.paymentMethod === 'online' && (
                            <div className="text-[10px] font-bold text-emerald-700">
                              PAID ONLINE {job.matchedTransactionId ? `• ${job.matchedTransactionId}` : ''}
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-2">
                        <button
                          onClick={() => {
                            setPreviewImgError(false);
                            setPreviewJob(job);
                          }}
                          className="px-3 py-2 rounded-xl border border-slate-200 text-xs font-bold inline-flex items-center gap-1"
                        >
                          <Eye className="w-3.5 h-3.5" /> Preview
                        </button>
                        {job.status === 'pending' && (
                          <>
                            <button
                              onClick={() => handleApproveJob(job)}
                              className="flex-1 px-3 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold inline-flex items-center justify-center gap-1"
                            >
                              <Printer className="w-3.5 h-3.5" /> Approve & Print
                            </button>
                            <button
                              onClick={() => handleRejectJob(job)}
                              className="px-3 py-2 rounded-xl bg-rose-50 text-rose-600 text-xs font-bold"
                            >
                              Reject
                            </button>
                          </>
                        )}
                        {job.status === 'approved' && (
                          <button
                            onClick={() => handleCompleteJob(job)}
                            className="flex-1 px-3 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold inline-flex items-center justify-center gap-1"
                          >
                            <CheckCircle className="w-3.5 h-3.5" /> Mark Paid & Done
                          </button>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>

              {/* Desktop Table View */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left text-xs sm:text-sm">
                  <thead className="bg-slate-50 text-slate-500 text-xs uppercase">
                    <tr>
                      <th className="p-3">Token</th>
                      <th className="p-3">Customer</th>
                      <th className="p-3">Job Details</th>
                      <th className="p-3">Amount</th>
                      <th className="p-3">Status</th>
                      <th className="p-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {jobs.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="p-8 text-center text-slate-400">
                          No print requests yet. Share your shop QR code to start receiving orders!
                        </td>
                      </tr>
                    ) : (
                      jobs.map((job) => (
                        <tr key={job._id} className="hover:bg-slate-50/70">
                          <td className="p-3 font-extrabold text-indigo-700">
                            {job.tokenNumber}
                            {job.addOns?.urgent && (
                              <span className="ml-1.5 px-1.5 py-0.5 text-[10px] rounded bg-amber-100 text-amber-800">
                                URGENT
                              </span>
                            )}
                          </td>
                          <td className="p-3">
                            <div className="font-semibold text-slate-800">{job.customerName}</div>
                            <div className="text-[11px] text-slate-400">{job.customerPhone || 'No phone'}</div>
                          </td>
                          <td className="p-3">
                            <div className="font-semibold uppercase text-xs">
                              {job.printType.replace('_', ' ')} • {job.colorMode.toUpperCase()}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              {job.copies} copy × {job.pageCount} pg
                              {job.addOns?.lamination ? ' + Lamination' : ''}
                              {job.addOns?.binding ? ' + Binding' : ''}
                              {' • '}
                              <span className="text-indigo-600 font-semibold">
                                {job.printerUsed || resolvePrinterForJob(job)}
                              </span>
                            </div>
                          </td>
                          <td className="p-3 font-bold">
                            <div>₹{job.totalAmount}</div>
                            {job.paymentMethod === 'online' && job.paymentStatus === 'paid' ? (
                              <div className="mt-1 space-y-0.5">
                                <span className="inline-block px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-100 text-emerald-800">
                                  ✅ PAID ONLINE
                                </span>
                                {job.matchedTransactionId && (
                                  <div className="text-[10px] font-mono text-slate-600">
                                    TX: {job.matchedTransactionId}
                                  </div>
                                )}
                                {job.matchedUtr && (
                                  <div className="text-[10px] font-mono text-slate-500">
                                    UTR: {job.matchedUtr}
                                  </div>
                                )}
                              </div>
                            ) : (
                              <div className="text-[10px] font-normal text-slate-500 uppercase">
                                {job.paymentMethod} ({job.paymentStatus})
                              </div>
                            )}
                          </td>
                          <td className="p-3">
                            <span
                              className={`px-2.5 py-1 rounded-full text-[11px] font-bold uppercase ${
                                job.status === 'pending'
                                  ? 'bg-amber-100 text-amber-800'
                                  : job.status === 'approved'
                                  ? 'bg-blue-100 text-blue-800'
                                  : job.status === 'completed'
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : 'bg-rose-100 text-rose-800'
                              }`}
                            >
                              {job.status}
                            </span>
                          </td>
                          <td className="p-3 text-right space-x-1 whitespace-nowrap">
                            <button
                              onClick={() => {
                                setPreviewImgError(false);
                                setPreviewJob(job);
                              }}
                              className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-100"
                              title="Preview File"
                            >
                              <Eye className="w-4 h-4 text-slate-600" />
                            </button>
                            {job.status === 'pending' && (
                              <>
                                <button
                                  onClick={() => handleApproveJob(job)}
                                  className="px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold inline-flex items-center gap-1"
                                >
                                  <Printer className="w-3.5 h-3.5" /> Approve & Print
                                </button>
                                <button
                                  onClick={() => handleRejectJob(job)}
                                  className="p-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-600"
                                  title="Reject"
                                >
                                  <XCircle className="w-4 h-4" />
                                </button>
                              </>
                            )}
                            {job.status === 'approved' && (
                              <button
                                onClick={() => handleCompleteJob(job)}
                                className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1"
                              >
                                <CheckCircle className="w-3.5 h-3.5" />{' '}
                                {job.paymentStatus === 'paid' ? 'Mark Printed & Done' : 'Mark Paid & Done'}
                              </button>
                            )}
                            <button
                              onClick={() => handleDeleteJob(job._id)}
                              className="p-1.5 rounded-lg hover:bg-rose-50 text-slate-400 hover:text-rose-600"
                              title="Delete"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: ANALYTICS */}
        {activeTab === 'analytics' && (
          <div className="space-y-6">
            <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm">
              <h2 className="font-bold text-lg text-slate-900 mb-4">7-Day Revenue & Print Volume</h2>
              <div className="grid grid-cols-7 gap-2 sm:gap-4 items-end h-52 pt-4">
                {(analytics?.dailyChart || []).map((day) => {
                  const maxInc = Math.max(100, ...(analytics?.dailyChart || []).map((d) => d.income));
                  const heightPct = Math.max(8, Math.round((day.income / maxInc) * 100));
                  return (
                    <div key={day.date} className="flex flex-col items-center h-full justify-end">
                      <span className="text-[11px] font-bold text-slate-700 mb-1">₹{day.income}</span>
                      <div
                        className="w-full max-w-[44px] rounded-t-xl bg-indigo-600 transition-all"
                        style={{ height: `${heightPct}%` }}
                        title={`${day.pages} pages • ₹${day.income}`}
                      />
                      <span className="text-xs font-semibold text-slate-500 mt-2">{day.label}</span>
                      <span className="text-[10px] text-slate-400">{day.pages} pg</span>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="bg-white rounded-2xl border border-slate-200 p-5">
                <h3 className="font-bold text-slate-800 mb-2">Today's B&W vs Color Jobs</h3>
                <div className="flex gap-6 mt-3">
                  <div>
                    <div className="text-2xl font-extrabold text-slate-900">{analytics?.bwJobs ?? 0}</div>
                    <div className="text-xs text-slate-500">Black & White</div>
                  </div>
                  <div>
                    <div className="text-2xl font-extrabold text-indigo-600">{analytics?.colorJobs ?? 0}</div>
                    <div className="text-xs text-slate-500">Color Prints</div>
                  </div>
                </div>
              </div>
              <div className="bg-white rounded-2xl border border-slate-200 p-5">
                <h3 className="font-bold text-slate-800 mb-2">7-Day Jobs by Type</h3>
                <div className="flex gap-6 mt-3">
                  <div>
                    <div className="text-2xl font-extrabold text-indigo-600">{analytics?.byType?.id_card ?? 0}</div>
                    <div className="text-xs text-slate-500">ID Cards</div>
                  </div>
                  <div>
                    <div className="text-2xl font-extrabold text-slate-900">{analytics?.byType?.pdf ?? 0}</div>
                    <div className="text-xs text-slate-500">PDF / Docs</div>
                  </div>
                </div>
              </div>
              <div className="bg-white rounded-2xl border border-slate-200 p-5">
                <h3 className="font-bold text-slate-800 mb-2">Lifetime Completed Jobs</h3>
                <div className="text-3xl font-extrabold text-emerald-600 mt-2">
                  {analytics?.totalCompletedCount ?? 0}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 3: PRICING & COUPONS */}
        {activeTab === 'pricing' && settings && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-white rounded-2xl border border-slate-200 p-6 space-y-4">
              <h2 className="font-bold text-lg">Print Cost Customization (₹)</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
                {[
                  { key: 'bwPerPage', label: 'Black & White (Per Page)' },
                  { key: 'colorPerPage', label: 'Color Print (Per Page)' },
                  { key: 'idCardSheetBw', label: 'ID Card A4 Sheet (B&W)' },
                  { key: 'idCardSheetColor', label: 'ID Card A4 Sheet (Color)' },
                  { key: 'laminationFee', label: 'Lamination Add-on' },
                  { key: 'spiralBindingFee', label: 'Spiral Binding Add-on' },
                  { key: 'urgentPriorityFee', label: 'Urgent Priority Fee' },
                  { key: 'bulkDiscountMinPages', label: 'Bulk Discount Min Pages' },
                  { key: 'bulkDiscountPercent', label: 'Bulk Discount (%)' },
                ].map((item) => (
                  <div key={item.key}>
                    <label className="block text-xs font-semibold text-slate-500 mb-1">{item.label}</label>
                    <input
                      type="number"
                      min="0"
                      value={settings.pricing[item.key]}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          pricing: { ...settings.pricing, [item.key]: Number(e.target.value) },
                        })
                      }
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 font-bold"
                    />
                  </div>
                ))}
              </div>
              <button
                onClick={() => saveSettings()}
                disabled={saving}
                className="px-5 py-2.5 rounded-xl bg-indigo-600 text-white font-bold text-sm hover:bg-indigo-700"
              >
                {saving ? 'Saving...' : 'Save Pricing'}
              </button>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-6 space-y-4">
              <h2 className="font-bold text-lg flex items-center gap-2">
                <Tag className="w-5 h-5 text-indigo-600" /> Discount Coupons
              </h2>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                <input
                  type="text"
                  placeholder="CODE (e.g. SAVE20)"
                  value={newCoupon.code}
                  onChange={(e) => setNewCoupon({ ...newCoupon, code: e.target.value.toUpperCase() })}
                  className="px-3 py-2 rounded-xl border border-slate-300 uppercase font-bold"
                />
                <input
                  type="number"
                  placeholder="% Off"
                  value={newCoupon.discountPercent}
                  onChange={(e) => setNewCoupon({ ...newCoupon, discountPercent: Number(e.target.value) })}
                  className="px-3 py-2 rounded-xl border border-slate-300"
                />
                <input
                  type="number"
                  placeholder="Max ₹"
                  value={newCoupon.maxDiscount}
                  onChange={(e) => setNewCoupon({ ...newCoupon, maxDiscount: Number(e.target.value) })}
                  className="px-3 py-2 rounded-xl border border-slate-300"
                />
                <button
                  onClick={async () => {
                    if (!newCoupon.code) return;
                    const { data } = await api.post('/admin/coupons', newCoupon);
                    setCoupons([data, ...coupons]);
                    setNewCoupon({ code: '', discountPercent: 10, maxDiscount: 50, minOrderAmount: 20 });
                  }}
                  className="px-3 py-2 rounded-xl bg-slate-900 text-white font-bold"
                >
                  Add Coupon
                </button>
              </div>
              <div className="divide-y divide-slate-100 text-sm">
                {coupons.map((c) => (
                  <div key={c._id} className="py-2.5 flex items-center justify-between">
                    <div>
                      <span className="font-extrabold text-indigo-600">{c.code}</span>
                      <span className="text-xs text-slate-500 ml-2">
                        {c.discountPercent}% off (up to ₹{c.maxDiscount}) • Used {c.usageCount}x
                      </span>
                    </div>
                    <button
                      onClick={async () => {
                        await api.delete(`/admin/coupons/${c._id}`);
                        setCoupons(coupons.filter((x) => x._id !== c._id));
                      }}
                      className="text-rose-500 text-xs font-semibold"
                    >
                      Delete
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* TAB 4: FRONTEND CUSTOMIZATION */}
        {activeTab === 'customize' && settings && (
          <div className="bg-white rounded-2xl border border-slate-200 p-6 space-y-6">
            <h2 className="font-bold text-lg">Customize Customer-Facing Website</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
              {[
                { key: 'shopName', label: 'Shop Name' },
                { key: 'proprietorName', label: 'Proprietor Name' },
                { key: 'address', label: 'Shop Address' },
                { key: 'phone', label: 'Contact Phone' },
                { key: 'email', label: 'Contact Email' },
                { key: 'gstNumber', label: 'GST Number (Optional)' },
                { key: 'tagline', label: 'Tagline' },
                { key: 'announcement', label: 'Top Announcement Banner' },
                { key: 'openHours', label: 'Opening Hours' },
                { key: 'closedMessage', label: 'Shop Closed Message' },
                { key: 'whatsappNumber', label: 'WhatsApp Number (with 91)' },
              ].map((f) => (
                <div key={f.key}>
                  <label className="block text-xs font-semibold text-slate-500 mb-1">{f.label}</label>
                  <input
                    type="text"
                    value={settings[f.key] || ''}
                    onChange={(e) => setSettings({ ...settings, [f.key]: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300"
                  />
                </div>
              ))}

              <div>
                <label className="block text-xs font-semibold text-slate-500 mb-1">Hero Title</label>
                <input
                  type="text"
                  value={settings.theme?.heroTitle || ''}
                  onChange={(e) =>
                    setSettings({ ...settings, theme: { ...settings.theme, heroTitle: e.target.value } })
                  }
                  className="w-full px-3 py-2 rounded-xl border border-slate-300"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-500 mb-1">Primary Brand Color</label>
                <input
                  type="color"
                  value={settings.theme?.primaryColor || '#4f46e5'}
                  onChange={(e) =>
                    setSettings({ ...settings, theme: { ...settings.theme, primaryColor: e.target.value } })
                  }
                  className="h-10 w-24 rounded-lg border border-slate-300 cursor-pointer"
                />
              </div>
            </div>

            <div>
              <h3 className="font-bold text-sm text-slate-700 mb-2">Social Media & Developer Footer</h3>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
                {[
                  { key: 'instagram', label: 'Instagram URL' },
                  { key: 'facebook', label: 'Facebook URL' },
                  { key: 'youtube', label: 'YouTube URL' },
                  { key: 'twitter', label: 'Twitter / X URL' },
                  { key: 'website', label: 'Website URL' },
                ].map((s) => (
                  <div key={s.key}>
                    <label className="block text-xs font-semibold text-slate-500 mb-1">{s.label}</label>
                    <input
                      type="text"
                      value={settings.socialLinks?.[s.key] || ''}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          socialLinks: { ...settings.socialLinks, [s.key]: e.target.value },
                        })
                      }
                      className="w-full px-3 py-2 rounded-xl border border-slate-300"
                    />
                  </div>
                ))}
                <div>
                  <label className="block text-xs font-semibold text-slate-500 mb-1">Developer Credit Name</label>
                  <input
                    type="text"
                    value={settings.footerCredit?.developerName || 'EasyUVerse Shop'}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        footerCredit: { ...settings.footerCredit, developerName: e.target.value },
                      })
                    }
                    className="w-full px-3 py-2 rounded-xl border border-slate-300"
                  />
                </div>
              </div>
            </div>

            <div>
              <h3 className="font-bold text-sm text-slate-700 mb-2">Enable / Disable Customer Features</h3>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                {[
                  { key: 'enableIdCardPrint', label: 'ID Card Print' },
                  { key: 'enablePdfPrint', label: 'PDF Print' },
                  { key: 'enableLamination', label: 'Lamination Add-on' },
                  { key: 'enableBinding', label: 'Spiral Binding' },
                  { key: 'enableUrgentQueue', label: 'Urgent Priority' },
                  { key: 'requireCustomerPhone', label: 'Require Phone' },
                  { key: 'allowCoupons', label: 'Allow Coupons' },
                ].map((tog) => (
                  <label key={tog.key} className="flex items-center gap-2 p-2.5 rounded-xl border border-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(settings.features?.[tog.key])}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          features: { ...settings.features, [tog.key]: e.target.checked },
                        })
                      }
                      className="accent-indigo-600"
                    />
                    {tog.label}
                  </label>
                ))}
              </div>
            </div>

            <button
              onClick={() => saveSettings()}
              disabled={saving}
              className="px-6 py-3 rounded-xl bg-indigo-600 text-white font-bold text-sm hover:bg-indigo-700"
            >
              {saving ? 'Saving...' : 'Publish Frontend Changes'}
            </button>
          </div>
        )}

        {/* TAB 5: PRINTER & QR CODE */}
        {activeTab === 'printer' && settings && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-white rounded-2xl border border-slate-200 p-6 space-y-4">
              <h2 className="font-bold text-lg">Printer Selection & Configuration</h2>
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>Local Print Bridge Status:</span>
                  <span className={`font-bold ${settings.printer?.bridgeConnected ? 'text-emerald-600' : 'text-amber-600'}`}>
                    {settings.printer?.bridgeConnected ? 'Connected (Silent OS Print Ready)' : 'Browser Print Mode (No Install Needed)'}
                  </span>
                </div>
                <div className="flex flex-wrap gap-2 pt-1">
                  <a
                    href="/QRSePrint-ShopConnector.exe"
                    download="QRSePrint-ShopConnector.exe"
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-sm"
                  >
                    <Download className="w-3.5 h-3.5" /> Download Shop Connector (.exe)
                  </a>
                  {settings.printer?.bridgeConnected && (
                    <button
                      type="button"
                      onClick={async () => {
                        await api.post('/admin/bridge/disconnect');
                        setSettings({
                          ...settings,
                          printer: { ...settings.printer, bridgeConnected: false },
                        });
                        showToast('Switched to Browser Print Mode!');
                      }}
                      className="px-3 py-2 rounded-xl border border-slate-300 hover:bg-white text-xs font-bold"
                    >
                      Use Browser Print Instead
                    </button>
                  )}
                </div>
                <p className="text-[11px] text-slate-500">
                  <strong>Silent Background App (No PowerShell / No Python):</strong> <code>QRSePrint-ShopConnector.exe</code> download karke double-click karein — ye bina kisi console window ke System Tray mein silently chalega aur aapke Shop PC ke saare printers auto-sync kar dega!
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {[
                  { key: 'selectedPrinter', label: 'Default / Fallback Printer' },
                  { key: 'bwPrinter', label: 'Black & White Printer' },
                  { key: 'colorPrinter', label: 'Color Print Printer' },
                ].map((pf) => (
                  <div key={pf.key}>
                    <label className="block text-xs font-semibold text-slate-500 mb-1">{pf.label}</label>
                    <select
                      value={settings.printer?.[pf.key] || settings.printer?.selectedPrinter}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          printer: { ...settings.printer, [pf.key]: e.target.value },
                        })
                      }
                      className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-xs sm:text-sm font-semibold"
                    >
                      {(settings.printer?.availablePrinters || []).map((p) => (
                        <option key={p} value={p}>
                          {p}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>

              <div className="flex gap-2">
                <input
                  type="text"
                  placeholder="Add custom printer name (e.g. Epson L3250)"
                  value={customPrinterName}
                  onChange={(e) => setCustomPrinterName(e.target.value)}
                  className="flex-1 px-3 py-2 rounded-xl border border-slate-300 text-xs"
                />
                <button
                  type="button"
                  onClick={() => {
                    const name = customPrinterName.trim();
                    if (!name) return;
                    const existing = settings.printer?.availablePrinters || [];
                    if (!existing.includes(name)) {
                      setSettings({
                        ...settings,
                        printer: {
                          ...settings.printer,
                          availablePrinters: [...existing, name],
                        },
                      });
                    }
                    setCustomPrinterName('');
                  }}
                  className="px-3 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold"
                >
                  + Add Printer
                </button>
              </div>

              <label className="flex items-center gap-2 text-sm cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(settings.printer?.autoPrintOnApprove)}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      printer: { ...settings.printer, autoPrintOnApprove: e.target.checked },
                    })
                  }
                  className="accent-indigo-600"
                />
                Automatically open print dialog when I click "Approve & Print"
              </label>

              <div className="flex gap-3">
                <button
                  onClick={() => saveSettings()}
                  className="px-5 py-2.5 rounded-xl bg-indigo-600 text-white font-bold text-sm"
                >
                  Save Printer Settings
                </button>
                <button
                  onClick={() => window.print()}
                  className="px-4 py-2.5 rounded-xl border border-slate-300 font-bold text-sm hover:bg-slate-50"
                >
                  Test Print Page
                </button>
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-6 text-center space-y-4">
              <h2 className="font-bold text-lg flex items-center justify-center gap-2">
                <QrCode className="w-5 h-5 text-indigo-600" /> Branded Shop QR Standee
              </h2>
              {qrData && (
                <div className="max-w-xs mx-auto">
                  {/* Unique Styled Standee Card */}
                  <div
                    className="rounded-3xl p-4 shadow-xl text-white space-y-3"
                    style={{
                      background: `linear-gradient(135deg, ${settings?.theme?.primaryColor || '#4f46e5'}, #0f172a)`,
                    }}
                  >
                    <div className="pt-1">
                      <div className="font-extrabold text-base tracking-tight truncate">
                        {settings?.shopName || 'QR Se Print'}
                      </div>
                      <div className="text-[10px] uppercase tracking-widest text-white/80 font-semibold">
                        Scan • Upload • Instant Print
                      </div>
                    </div>

                    <div className="bg-white rounded-2xl p-4 text-slate-900 space-y-2.5 shadow-inner">
                      <span
                        className="inline-block px-3 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider"
                        style={{
                          backgroundColor: `${settings?.theme?.primaryColor || '#4f46e5'}18`,
                          color: settings?.theme?.primaryColor || '#4f46e5',
                        }}
                      >
                        Scan To Print Here
                      </span>

                      <div className="relative inline-flex items-center justify-center p-2.5 rounded-2xl border-2 border-dashed border-indigo-200 bg-white">
                        <QRCodeCanvas
                          id="shop-qr-canvas"
                          value={qrData.targetUrl}
                          size={196}
                          bgColor="#ffffff"
                          fgColor="#1e1b4b"
                          level="H"
                          includeMargin={false}
                        />
                        {/* Center Branded Printer Emblem */}
                        <div
                          className="absolute w-10 h-10 rounded-xl flex items-center justify-center text-white shadow-md border-2 border-white"
                          style={{ backgroundColor: settings?.theme?.primaryColor || '#4f46e5' }}
                        >
                          <Printer className="w-5 h-5" />
                        </div>
                      </div>

                      <div className="text-[11px] font-bold text-slate-700">
                        Aadhaar • PAN • PDF Print
                      </div>
                    </div>

                    <div className="text-[10px] text-white/75 truncate px-2">
                      {qrData.targetUrl}
                    </div>
                  </div>

                  <div className="flex justify-center gap-2 mt-4">
                    <button
                      type="button"
                      onClick={downloadStyledQrPoster}
                      className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold shadow-sm"
                    >
                      <Download className="w-4 h-4" /> Download QR Standee Poster
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 6: STORAGE & DATABASE CLEANUP */}
        {activeTab === 'storage' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Main Left: Uploaded Files Manager */}
            <div className="lg:col-span-8 bg-white rounded-2xl border border-slate-200 p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-bold text-lg flex items-center gap-2">
                    <HardDrive className="w-5 h-5 text-indigo-600" /> User Uploaded Files Manager
                  </h2>
                  <p className="text-xs text-slate-500">
                    Delete uploaded files to free Cloudinary & disk space while keeping your income records.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    onClick={async () => {
                      const { data } = await api.post('/admin/cleanup-files', { hours: 24 });
                      showToast(`Deleted files for ${data.wipedCount} jobs (>24h)`);
                      loadAllData();
                    }}
                    className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-xs font-bold"
                  >
                    Wipe Files &gt;24h
                  </button>
                  <button
                    onClick={async () => {
                      const { data } = await api.post('/admin/cleanup-files', { hours: 0 });
                      showToast(`Deleted files for ${data.wipedCount} completed/rejected jobs`);
                      loadAllData();
                    }}
                    className="px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold"
                  >
                    Wipe All Completed Files
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3 text-center">
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="text-xl font-extrabold text-slate-900">
                    {storageStats?.storage?.jobsWithFilesCount ?? 0}
                  </div>
                  <div className="text-[11px] text-slate-500">Jobs with Files</div>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="text-xl font-extrabold text-indigo-600">
                    {storageStats?.storage?.localFileCount ?? 0}
                  </div>
                  <div className="text-[11px] text-slate-500">Local Disk Files</div>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="text-xl font-extrabold text-emerald-600">
                    {storageStats?.storage?.localDiskMB ?? 0} MB
                  </div>
                  <div className="text-[11px] text-slate-500">Local Storage Used</div>
                </div>
              </div>

              <div className="overflow-x-auto border border-slate-100 rounded-xl">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-slate-500 uppercase">
                    <tr>
                      <th className="p-3">Token</th>
                      <th className="p-3">Customer</th>
                      <th className="p-3">Files & Storage</th>
                      <th className="p-3">Status</th>
                      <th className="p-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(storageStats?.jobsWithFiles || []).length === 0 ? (
                      <tr>
                        <td colSpan={5} className="p-6 text-center text-slate-400">
                          Storage is clean! No active uploaded files.
                        </td>
                      </tr>
                    ) : (
                      (storageStats?.jobsWithFiles || []).map((j) => (
                        <tr key={j._id} className="hover:bg-slate-50">
                          <td className="p-3 font-bold text-indigo-700">{j.tokenNumber}</td>
                          <td className="p-3">
                            <div className="font-semibold">{j.customerName}</div>
                            <div className="text-[10px] text-slate-400">
                              {new Date(j.createdAt).toLocaleString()}
                            </div>
                          </td>
                          <td className="p-3">
                            {(j.files || []).map((f, idx) => (
                              <div key={idx} className="flex items-center gap-1.5 text-[11px]">
                                <span className="truncate max-w-[140px]">{f.originalName}</span>
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase ${
                                    f.storage === 'cloudinary'
                                      ? 'bg-cyan-100 text-cyan-800'
                                      : f.existsOnDisk
                                      ? 'bg-slate-200 text-slate-700'
                                      : 'bg-rose-100 text-rose-700'
                                  }`}
                                >
                                  {f.storage === 'cloudinary' ? 'Cloud' : f.existsOnDisk ? 'Local' : 'Missing'}
                                </span>
                              </div>
                            ))}
                          </td>
                          <td className="p-3 uppercase font-semibold text-[11px]">{j.status}</td>
                          <td className="p-3 text-right">
                            <button
                              onClick={async () => {
                                await api.post(`/admin/jobs/${j._id}/delete-files`);
                                showToast(`Deleted files for ${j.tokenNumber}`);
                                loadAllData();
                              }}
                              className="px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold text-[11px]"
                            >
                              Delete Files
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Aside Right: Clean Database */}
            <aside className="lg:col-span-4 bg-white rounded-2xl border border-slate-200 p-6 space-y-4 h-fit">
              <h2 className="font-bold text-lg flex items-center gap-2">
                <Database className="w-5 h-5 text-emerald-600" /> Clean Database
              </h2>
              <p className="text-xs text-slate-500">
                Keep MongoDB fast and lightweight by removing old print records and logs.
              </p>

              <div className="space-y-2 text-xs bg-slate-50 p-3.5 rounded-xl border border-slate-200">
                <div className="flex justify-between">
                  <span className="text-slate-500">Total Print Jobs</span>
                  <span className="font-bold">{storageStats?.db?.totalJobs ?? 0}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Completed / Rejected</span>
                  <span className="font-bold">
                    {(storageStats?.db?.completedJobs ?? 0) + (storageStats?.db?.rejectedJobs ?? 0)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Pending Queue</span>
                  <span className="font-bold text-amber-600">{storageStats?.db?.pendingJobs ?? 0}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Audit Logs</span>
                  <span className="font-bold">{storageStats?.db?.auditLogCount ?? 0}</span>
                </div>
              </div>

              <div className="space-y-2.5 pt-1">
                <button
                  onClick={async () => {
                    const { data } = await api.post('/admin/cleanup-database', { mode: 'old_completed', days: 7 });
                    showToast(`Cleaned ${data.deletedJobs} old jobs (>7 days)`);
                    loadAllData();
                  }}
                  className="w-full py-2.5 px-3 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold text-left"
                >
                  Clean Completed Jobs (&gt; 7 Days)
                </button>

                <button
                  onClick={async () => {
                    if (!window.confirm('Delete ALL completed and rejected jobs from database?')) return;
                    const { data } = await api.post('/admin/cleanup-database', { mode: 'all_completed_rejected' });
                    showToast(`Cleaned ${data.deletedJobs} completed/rejected jobs`);
                    loadAllData();
                  }}
                  className="w-full py-2.5 px-3 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold text-left"
                >
                  Clean ALL Completed & Rejected Jobs
                </button>

                <button
                  onClick={async () => {
                    const { data } = await api.post('/admin/cleanup-database', { mode: 'audit_logs' });
                    showToast(`Cleared ${data.deletedLogs} audit logs`);
                    loadAllData();
                  }}
                  className="w-full py-2.5 px-3 rounded-xl border border-slate-300 hover:bg-slate-50 text-xs font-bold text-left"
                >
                  Clear Activity Audit Logs
                </button>

                <button
                  onClick={async () => {
                    const { data } = await api.post('/admin/cleanup-database', { mode: 'orphan_files' });
                    showToast(`Removed ${data.deletedOrphans} orphaned local files`);
                    loadAllData();
                  }}
                  className="w-full py-2.5 px-3 rounded-xl border border-slate-300 hover:bg-slate-50 text-xs font-bold text-left"
                >
                  Clean Orphaned Local Disk Files
                </button>

                <button
                  onClick={async () => {
                    if (!window.confirm('WARNING: This will delete ALL print jobs, files, and logs (Shop Settings & Pricing will be kept). Continue?')) return;
                    const { data } = await api.post('/admin/cleanup-database', { mode: 'full_reset' });
                    showToast(`Full DB Clean: ${data.deletedJobs} jobs & ${data.deletedLogs} logs removed`);
                    loadAllData();
                  }}
                  className="w-full py-2.5 px-3 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold flex items-center gap-2"
                >
                  <AlertTriangle className="w-4 h-4 shrink-0" /> Full Database Reset (Keep Settings)
                </button>
              </div>
            </aside>
          </div>
        )}

        {/* TAB 7: PAYMENT GATEWAY & SECURITY */}
        {activeTab === 'payment' && settings && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-white rounded-2xl border border-slate-200 p-6 space-y-4">
              <h2 className="font-bold text-lg">Payment Gateway Integration</h2>
              <p className="text-xs text-slate-500">
                Cash at Counter is enabled by default. Configure Razorpay / UPI details here when you are ready to accept online payments.
              </p>

              <label className="flex items-center justify-between p-3 rounded-xl border border-slate-200 cursor-pointer">
                <span className="text-sm font-bold">Enable Online Payment on Checkout</span>
                <input
                  type="checkbox"
                  checked={Boolean(settings.paymentGateway?.onlineEnabled)}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      paymentGateway: { ...settings.paymentGateway, onlineEnabled: e.target.checked },
                    })
                  }
                  className="w-4 h-4 accent-indigo-600"
                />
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
                <div>
                  <label className="block text-xs font-semibold text-slate-500 mb-1">Provider</label>
                  <select
                    value={settings.paymentGateway?.provider || 'fampay'}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        paymentGateway: { ...settings.paymentGateway, provider: e.target.value },
                      })
                    }
                    className="w-full px-3 py-2 rounded-xl border border-slate-300"
                  >
                    <option value="fampay">FamPay (Gmail Auto-Verify)</option>
                    <option value="upi">Direct UPI</option>
                    <option value="razorpay">Razorpay</option>
                    <option value="phonepe">PhonePe PG</option>
                    <option value="stripe">Stripe</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-500 mb-1">FamPay / Shop UPI ID</label>
                  <input
                    type="text"
                    placeholder="yourname@fam"
                    value={settings.paymentGateway?.upiId || ''}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        paymentGateway: { ...settings.paymentGateway, upiId: e.target.value },
                      })
                    }
                    className="w-full px-3 py-2 rounded-xl border border-slate-300"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-500 mb-1">FamPay Linked Gmail</label>
                  <input
                    type="email"
                    placeholder="yourname@gmail.com"
                    value={settings.paymentGateway?.fampayEmail || ''}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        paymentGateway: { ...settings.paymentGateway, fampayEmail: e.target.value },
                      })
                    }
                    className="w-full px-3 py-2 rounded-xl border border-slate-300"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-500 mb-1">
                    Gmail App Password (16-char)
                  </label>
                  <input
                    type="password"
                    placeholder="xxxx xxxx xxxx xxxx"
                    value={settings.paymentGateway?.fampayAppPassword || ''}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        paymentGateway: { ...settings.paymentGateway, fampayAppPassword: e.target.value },
                      })
                    }
                    className="w-full px-3 py-2 rounded-xl border border-slate-300"
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  onClick={() => saveSettings()}
                  className="px-5 py-2.5 rounded-xl bg-indigo-600 text-white font-bold text-sm"
                >
                  Save Payment Settings
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      const { data } = await api.post('/admin/fampay/test', {
                        fampayEmail: settings.paymentGateway?.fampayEmail,
                        fampayAppPassword: settings.paymentGateway?.fampayAppPassword,
                      });
                      showToast(`Gmail IMAP Connected! (${data.totalMessages} inbox mails)`);
                    } catch (err) {
                      showToast(err.response?.data?.error || 'Gmail IMAP test failed');
                    }
                  }}
                  className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm"
                >
                  Test Gmail IMAP
                </button>
              </div>

              <div className="pt-4 border-t border-slate-100 space-y-3">
                <h3 className="font-bold text-sm text-slate-800">Google AdSense Integration</h3>
                <label className="flex items-center justify-between p-3 rounded-xl border border-slate-200 cursor-pointer text-sm">
                  <span className="font-semibold">Enable AdSense Ad Slots</span>
                  <input
                    type="checkbox"
                    checked={Boolean(settings.adsense?.enabled)}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        adsense: { ...settings.adsense, enabled: e.target.checked },
                      })
                    }
                    className="w-4 h-4 accent-indigo-600"
                  />
                </label>
                <input
                  type="text"
                  placeholder="Publisher ID (e.g. ca-pub-1234567890123456)"
                  value={settings.adsense?.publisherId || ''}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      adsense: { ...settings.adsense, publisherId: e.target.value },
                    })
                  }
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
                />
              </div>

              <div className="pt-4 border-t border-slate-100 space-y-3">
                <h3 className="font-bold text-sm text-slate-800 flex items-center gap-2">
                  <Send className="w-4 h-4 text-sky-500" /> Telegram Bot Instant Order Alerts
                </h3>
                <p className="text-xs text-slate-500">
                  Get instant formatted order alerts on Telegram when any customer sends a print command.
                </p>
                <label className="flex items-center justify-between p-3 rounded-xl border border-slate-200 cursor-pointer text-sm">
                  <span className="font-semibold">Enable Telegram Notifications</span>
                  <input
                    type="checkbox"
                    checked={Boolean(settings.telegram?.enabled)}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        telegram: { ...settings.telegram, enabled: e.target.checked },
                      })
                    }
                    className="w-4 h-4 accent-indigo-600"
                  />
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
                  <input
                    type="password"
                    placeholder="Bot Token (from @BotFather)"
                    value={settings.telegram?.botToken || ''}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        telegram: { ...settings.telegram, botToken: e.target.value },
                      })
                    }
                    className="w-full px-3 py-2 rounded-xl border border-slate-300"
                  />
                  <input
                    type="text"
                    placeholder="Chat ID (from @userinfobot)"
                    value={settings.telegram?.chatId || ''}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        telegram: { ...settings.telegram, chatId: e.target.value },
                      })
                    }
                    className="w-full px-3 py-2 rounded-xl border border-slate-300"
                  />
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => saveSettings()}
                    className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold"
                  >
                    Save Telegram Settings
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await api.post('/admin/telegram/test', {
                          botToken: settings.telegram?.botToken,
                          chatId: settings.telegram?.chatId,
                        });
                        showToast('Test message sent to Telegram!');
                      } catch (err) {
                        showToast(err.response?.data?.error || 'Telegram test failed');
                      }
                    }}
                    className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold inline-flex items-center gap-1.5"
                  >
                    <Send className="w-3.5 h-3.5" /> Send Test Message
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        const { data } = await api.post('/admin/telegram/set-webhook', {
                          backendUrl: API_BASE,
                        });
                        showToast(`1-Tap Telegram Approve Active!`);
                        console.log('Webhook:', data.webhookUrl);
                      } catch (err) {
                        showToast(err.response?.data?.error || 'Webhook requires HTTPS Render URL');
                      }
                    }}
                    className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold"
                  >
                    Enable 1-Tap Telegram Approve
                  </button>
                </div>
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-6 space-y-4">
              <h2 className="font-bold text-lg flex items-center gap-2">
                <Shield className="w-5 h-5 text-emerald-600" /> Privacy & Admin Security
              </h2>

              <div className="flex items-center justify-between p-3 rounded-xl bg-slate-50 border border-slate-200">
                <div>
                  <div className="text-sm font-bold">Wipe Old Customer Files</div>
                  <div className="text-xs text-slate-500">Deletes uploaded Aadhaar/PDF files from server</div>
                </div>
                <button
                  onClick={async () => {
                    const { data } = await api.post('/admin/cleanup-files', { hours: 0 });
                    showToast(`Wiped files for ${data.wipedCount} completed jobs`);
                  }}
                  className="px-3 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold"
                >
                  Wipe Now
                </button>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-500 mb-1">Change Admin Password</label>
                <div className="flex gap-2">
                  <input
                    type="password"
                    placeholder="New password (min 6 chars)"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="flex-1 px-3 py-2 rounded-xl border border-slate-300 text-sm"
                  />
                  <button
                    onClick={() => saveSettings()}
                    className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold"
                  >
                    Update
                  </button>
                </div>
              </div>

              <div>
                <h3 className="text-xs font-bold uppercase text-slate-400 mb-2">Recent Activity Log</h3>
                <div className="max-h-40 overflow-y-auto space-y-1.5 text-xs">
                  {auditLogs.map((l) => (
                    <div key={l._id} className="p-2 rounded-lg bg-slate-50 flex justify-between gap-2">
                      <span className="font-semibold text-slate-700">{l.action}</span>
                      <span className="text-slate-500 truncate">{l.details}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}
      </main>

      {/* Preview Modal */}
      {previewJob && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-lg w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="font-extrabold text-lg">
                Preview: {previewJob.tokenNumber} ({previewJob.customerName})
              </h3>
              <button onClick={() => setPreviewJob(null)} className="text-slate-500 font-bold">
                ✕
              </button>
            </div>
            {previewJob.notes && (
              <div className="p-2.5 rounded-xl bg-amber-50 text-amber-800 text-xs">
                Note: {previewJob.notes}
              </div>
            )}
            <div className="bg-slate-100 rounded-2xl p-3 flex flex-col items-center gap-3">
              {previewJob.filesDeleted || previewJob.filesMissing || previewImgError ? (
                <div className="p-6 text-center text-xs text-slate-500 space-y-1">
                  <AlertTriangle className="w-7 h-7 text-amber-500 mx-auto" />
                  <p className="font-bold text-slate-700">File Unavailable</p>
                  <p>This file was deleted for privacy or wiped on a server restart before Cloudinary was active.</p>
                </div>
              ) : previewJob.composedA4Url ? (
                (previewJob.files || [])
                  .map((f, idx) => ({ f, idx }))
                  .filter(({ f }) => f.role === 'a4_composed')
                  .map(({ idx }, sIdx) => (
                    <div key={idx} className="w-full flex flex-col items-center gap-1">
                      <img
                        src={`${getJobFileProxyUrl(previewJob, idx)}?t=${Date.now()}`}
                        alt={`A4 Preview ${sIdx + 1}`}
                        onError={() => setPreviewImgError(true)}
                        className="max-h-[420px] rounded shadow"
                      />
                      <span className="text-[10px] text-slate-500 font-semibold">Sheet {sIdx + 1}</span>
                    </div>
                  ))
              ) : (
                previewJob.files?.map((f, i) =>
                  f.mimeType?.includes('pdf') ? (
                    <a
                      key={i}
                      href={getJobFileProxyUrl(previewJob, i)}
                      target="_blank"
                      rel="noreferrer"
                      className="px-4 py-3 rounded-xl bg-indigo-600 text-white text-sm font-bold"
                    >
                      Open PDF: {f.originalName}
                    </a>
                  ) : (
                    <img
                      key={i}
                      src={getJobFileProxyUrl(previewJob, i)}
                      alt={f.originalName}
                      onError={() => setPreviewImgError(true)}
                      className="max-h-[360px] rounded shadow"
                    />
                  )
                )
              )}
            </div>
            <div className="flex flex-wrap justify-between items-center gap-2">
              <div className="flex flex-wrap gap-1.5">
                {previewJob.printType !== 'pdf' &&
                  (previewJob.files || [])
                    .map((f, idx) => ({ f, idx }))
                    .filter(({ f }) => f.role === 'front' || f.role === 'back')
                    .map(({ f, idx }) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => {
                          const im = new Image();
                          im.crossOrigin = 'anonymous';
                          im.onload = () => setAdminCropTarget({ img: im, fileIdx: idx, role: f.role });
                          im.src = getJobFileProxyUrl(previewJob, idx);
                        }}
                        className="inline-flex items-center gap-1 px-3 py-2 rounded-xl border border-slate-300 hover:bg-slate-50 text-xs font-bold"
                      >
                        <Crop className="w-3.5 h-3.5 text-indigo-600" /> Edit {f.role}
                      </button>
                    ))}
              </div>
              <div className="flex gap-2">
                {previewJob.status === 'pending' && (
                  <button
                    onClick={() => {
                      handleApproveJob(previewJob);
                      setPreviewJob(null);
                    }}
                    className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1"
                  >
                    <Printer className="w-3.5 h-3.5" /> Approve &amp; Print
                  </button>
                )}
                <button
                  onClick={() => triggerBrowserPrint(previewJob)}
                  className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold"
                >
                  Browser Print
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {adminCropTarget && previewJob && (
        <InteractiveCropModal
          img={adminCropTarget.img}
          initialCrop={autoDetectCardBounds(adminCropTarget.img, {
            side: adminCropTarget.role,
            cardPreset: previewJob.cardPreset || 'aadhaar',
          })}
          onResetAi={() =>
            autoDetectCardBounds(adminCropTarget.img, {
              side: adminCropTarget.role,
              cardPreset: previewJob.cardPreset || 'aadhaar',
            })
          }
          onClose={() => setAdminCropTarget(null)}
          onApply={async (newCrop) => {
            setSavingCrop(true);
            try {
              const loadSideImg = (roleName) =>
                new Promise((resolve) => {
                  const idx = (previewJob.files || []).findIndex((f) => f.role === roleName);
                  if (idx < 0) return resolve(null);
                  const im = new Image();
                  im.crossOrigin = 'anonymous';
                  im.onload = () => resolve(im);
                  im.onerror = () => resolve(null);
                  im.src = getJobFileProxyUrl(previewJob, idx);
                });

              let frontImgToUse = null;
              let backImgToUse = null;
              let frontOptsToUse = {};
              let backOptsToUse = {};

              if (adminCropTarget.role === 'front') {
                frontImgToUse = adminCropTarget.img;
                frontOptsToUse = { crop: newCrop, quad: newCrop.quad || null };
                backImgToUse = await loadSideImg('back');
                if (backImgToUse) {
                  const bCrop = autoDetectCardBounds(backImgToUse, { side: 'back', cardPreset: previewJob.cardPreset || 'aadhaar' });
                  backOptsToUse = { crop: bCrop, quad: bCrop.quad || null };
                }
              } else {
                backImgToUse = adminCropTarget.img;
                backOptsToUse = { crop: newCrop, quad: newCrop.quad || null };
                frontImgToUse = await loadSideImg('front');
                if (frontImgToUse) {
                  const fCrop = autoDetectCardBounds(frontImgToUse, { side: 'front', cardPreset: previewJob.cardPreset || 'aadhaar' });
                  frontOptsToUse = { crop: fCrop, quad: fCrop.quad || null };
                }
              }

              const res = await composeA4Sheet({
                printType: previewJob.printType || 'id_card',
                cardPreset: previewJob.cardPreset || 'aadhaar',
                frontImg: frontImgToUse,
                backImg: backImgToUse,
                frontOpts: frontOptsToUse,
                backOpts: backOptsToUse,
                layout: 'side_by_side',
                showCutMarks: false,
                bwMode: previewJob.colorMode === 'bw',
              });
              const fd = new FormData();
              fd.append('composedA4', res.blob, 'admin-edited-a4.png');
              fd.append('sheetIndex', '0');
              const { data } = await api.put(`/admin/jobs/${previewJob._id}/update-composed`, fd, {
                headers: { 'Content-Type': 'multipart/form-data' },
              });
              setPreviewJob(data);
              setJobs((prev) => prev.map((j) => (j._id === data._id ? data : j)));
              showToast('Updated A4 sheet saved!');
              setAdminCropTarget(null);
            } catch (err) {
              showToast('Failed to save edited crop');
            } finally {
              setSavingCrop(false);
            }
          }}
        />
      )}
    </div>
  );
}
