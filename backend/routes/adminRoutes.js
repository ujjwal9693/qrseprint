const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const fs = require('fs');
const path = require('path');
const ShopSettings = require('../models/ShopSettings');
const PrintJob = require('../models/PrintJob');
const Coupon = require('../models/Coupon');
const AuditLog = require('../models/AuditLog');
const { requireAdmin, JWT_SECRET } = require('../middleware/auth');
const { upload, uploadDir } = require('../middleware/upload');
const { uploadToStorage, deleteFromStorage } = require('../utils/cloudinaryStorage');
const { sendTestTelegram, syncTelegramOrderStatus } = require('../utils/telegramNotifier');
const { testFamPayImap } = require('../utils/fampayVerifier');

const router = express.Router();

function maskSecret(val) {
  if (!val) return '';
  if (val.length <= 4) return '****';
  return `${'*'.repeat(val.length - 4)}${val.slice(-4)}`;
}

async function logAction(action, details = '') {
  try {
    await AuditLog.create({ action, details, actor: 'admin' });
  } catch (_) {}
}

// Admin login
router.post('/login', async (req, res) => {
  try {
    const { username, password } = req.body;
    const settings = await ShopSettings.findOne();
    if (!settings) {
      return res.status(500).json({ error: 'Shop settings not initialized' });
    }
    if (username !== settings.adminCredentials.username) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }
    const valid = await bcrypt.compare(password, settings.adminCredentials.passwordHash);
    if (!valid) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    const token = jwt.sign({ username, shopCode: settings.shopCode }, JWT_SECRET, {
      expiresIn: '7d',
    });
    res.json({ token, username, shopCode: settings.shopCode });
  } catch (err) {
    res.status(500).json({ error: 'Login failed' });
  }
});

// Get full admin settings
router.get('/settings', requireAdmin, async (req, res) => {
  try {
    const settings = await ShopSettings.findOne().lean();
    if (!settings) return res.status(404).json({ error: 'Settings not found' });

    delete settings.adminCredentials;
    if (settings.paymentGateway) {
      settings.paymentGateway.apiSecret = maskSecret(settings.paymentGateway.apiSecret);
      settings.paymentGateway.fampayAppPassword = maskSecret(settings.paymentGateway.fampayAppPassword);
    }
    if (settings.telegram?.botToken) {
      settings.telegram.botToken = maskSecret(settings.telegram.botToken);
    }
    res.json(settings);
  } catch (err) {
    res.status(500).json({ error: 'Failed to load settings' });
  }
});

// Update admin settings (pricing, open/close, frontend theme, printer, payment gateway, features)
router.put('/settings', requireAdmin, async (req, res) => {
  try {
    const settings = await ShopSettings.findOne();
    if (!settings) return res.status(404).json({ error: 'Settings not found' });

    const allowedTop = [
      'shopName',
      'proprietorName',
      'tagline',
      'address',
      'phone',
      'email',
      'whatsappNumber',
      'gstNumber',
      'announcement',
      'isOpen',
      'openHours',
      'closedMessage',
    ];
    allowedTop.forEach((key) => {
      if (req.body[key] !== undefined) settings[key] = req.body[key];
    });

    if (req.body.socialLinks) {
      settings.socialLinks = { ...settings.socialLinks?.toObject(), ...req.body.socialLinks };
    }
    if (req.body.footerCredit) {
      settings.footerCredit = { ...settings.footerCredit?.toObject(), ...req.body.footerCredit };
    }
    if (req.body.adsense) {
      settings.adsense = { ...settings.adsense?.toObject(), ...req.body.adsense };
    }
    if (req.body.telegram) {
      const incomingTg = { ...req.body.telegram };
      if (incomingTg.botToken && incomingTg.botToken.startsWith('*')) {
        delete incomingTg.botToken;
      }
      settings.telegram = { ...settings.telegram?.toObject(), ...incomingTg };
    }

    if (req.body.theme) {
      settings.theme = { ...settings.theme.toObject(), ...req.body.theme };
    }
    if (req.body.pricing) {
      settings.pricing = { ...settings.pricing.toObject(), ...req.body.pricing };
    }
    if (req.body.features) {
      settings.features = { ...settings.features.toObject(), ...req.body.features };
    }
    if (req.body.printer) {
      settings.printer = { ...settings.printer.toObject(), ...req.body.printer };
    }
    if (req.body.paymentGateway) {
      const incoming = { ...req.body.paymentGateway };
      if (incoming.apiSecret && incoming.apiSecret.startsWith('*')) {
        delete incoming.apiSecret;
      }
      if (incoming.fampayAppPassword && incoming.fampayAppPassword.startsWith('*')) {
        delete incoming.fampayAppPassword;
      }
      settings.paymentGateway = { ...settings.paymentGateway.toObject(), ...incoming };
    }

    if (req.body.newPassword && req.body.newPassword.length >= 6) {
      settings.adminCredentials.passwordHash = await bcrypt.hash(req.body.newPassword, 10);
    }

    await settings.save();
    await logAction('SETTINGS_UPDATED', `Updated shop configuration (isOpen=${settings.isOpen})`);

    const io = req.app.get('io');
    if (io) {
      io.emit('shop_settings_updated', { isOpen: settings.isOpen, shopName: settings.shopName });
    }

    const out = settings.toObject();
    delete out.adminCredentials;
    if (out.paymentGateway) {
      out.paymentGateway.apiSecret = maskSecret(out.paymentGateway.apiSecret);
      out.paymentGateway.fampayAppPassword = maskSecret(out.paymentGateway.fampayAppPassword);
    }
    if (out.telegram?.botToken) {
      out.telegram.botToken = maskSecret(out.telegram.botToken);
    }
    res.json(out);
  } catch (err) {
    res.status(500).json({ error: 'Failed to update settings' });
  }
});

// List print jobs
router.get('/jobs', requireAdmin, async (req, res) => {
  try {
    const { status, search } = req.query;
    const filter = {};
    if (status && status !== 'all') filter.status = status;
    if (search) {
      filter.$or = [
        { tokenNumber: new RegExp(search, 'i') },
        { customerName: new RegExp(search, 'i') },
        { customerPhone: new RegExp(search, 'i') },
      ];
    }
    const jobs = await PrintJob.find(filter).sort({ createdAt: -1 }).limit(200).lean();
    const enriched = jobs.map((j) => {
      const hasMissingLocal = (j.files || []).some(
        (f) => f.storage !== 'cloudinary' && f.filename && !fs.existsSync(path.join(uploadDir, f.filename))
      );
      return { ...j, filesMissing: hasMissingLocal };
    });
    res.json(enriched);
  } catch (err) {
    res.status(500).json({ error: 'Failed to load print jobs' });
  }
});

function resolvePrinterForJob(settings, job) {
  const p = settings?.printer;
  if (!p) return 'Default System Printer';
  if (job.colorMode === 'color') {
    return p.colorPrinter || p.selectedPrinter || 'Default System Printer';
  }
  return p.bwPrinter || p.selectedPrinter || 'Default System Printer';
}

// Approve & dispatch print job
router.patch('/jobs/:id/approve', requireAdmin, async (req, res) => {
  try {
    const settings = await ShopSettings.findOne();
    const job = await PrintJob.findById(req.params.id);
    if (!job) return res.status(404).json({ error: 'Job not found' });

    job.status = 'approved';
    job.approvedAt = new Date();
    if (req.body.adminNote !== undefined) job.adminNote = req.body.adminNote;
    job.printerUsed = req.body.printerName || resolvePrinterForJob(settings, job);
    await job.save();

    await logAction('JOB_APPROVED', `Approved ${job.tokenNumber} on ${job.printerUsed}`);

    const io = req.app.get('io');
    if (io) {
      io.emit(`job_update_${job.tokenNumber}`, job);
      io.to('admin_room').emit('job_updated', job);
      const composedIdx = job.files.findIndex((f) => f.role === 'a4_composed');
      const primaryIdx = composedIdx >= 0 ? composedIdx : 0;
      const proxyPath = `/api/public/jobs/${job._id}/file/${primaryIdx}`;
      io.to('print_bridge_room').emit('print_bridge_dispatch', {
        jobId: job._id,
        tokenNumber: job.tokenNumber,
        printerName: job.printerUsed,
        copies: job.copies,
        colorMode: job.colorMode,
        proxyPath,
        composedA4Url: job.composedA4Url,
        files: job.files,
      });
    }

    syncTelegramOrderStatus({ settings, job, statusText: `✅ Approved on Dashboard (${job.printerUsed})` });

    res.json({ ...job.toObject(), bridgeConnected: Boolean(settings?.printer?.bridgeConnected) });
  } catch (err) {
    res.status(500).json({ error: 'Failed to approve job' });
  }
});

// Update composed A4 sheet after Admin manual re-crop/edit
router.put('/jobs/:id/update-composed', requireAdmin, upload.single('composedA4'), async (req, res) => {
  try {
    const job = await PrintJob.findById(req.params.id);
    if (!job) return res.status(404).json({ error: 'Job not found' });
    if (!req.file) return res.status(400).json({ error: 'No updated image uploaded' });

    const stored = await uploadToStorage(req.file);
    const newDoc = {
      originalName: req.file.originalname || 'admin-edited-a4.png',
      filename: req.file.filename,
      mimeType: req.file.mimetype,
      size: req.file.size,
      url: stored.url,
      publicId: stored.publicId,
      storage: stored.storage,
      role: 'a4_composed',
    };

    const targetIdx = parseInt(req.body.sheetIndex || '0', 10);
    const composedIndices = [];
    job.files.forEach((f, idx) => {
      if (f.role === 'a4_composed') composedIndices.push(idx);
    });

    if (composedIndices[targetIdx] !== undefined) {
      const old = job.files[composedIndices[targetIdx]];
      await deleteFromStorage(old);
      job.files[composedIndices[targetIdx]] = newDoc;
    } else {
      job.files.push(newDoc);
    }
    if (targetIdx === 0 || !job.composedA4Url) {
      job.composedA4Url = stored.url;
    }
    await job.save();
    await logAction('JOB_EDITED', `Admin re-cropped/edited ${job.tokenNumber}`);
    const io = req.app.get('io');
    if (io) io.to('admin_room').emit('job_updated', job);
    res.json(job);
  } catch (err) {
    res.status(500).json({ error: 'Failed to update composed sheet' });
  }
});

// Mark job completed & paid
router.patch('/jobs/:id/complete', requireAdmin, async (req, res) => {
  try {
    const job = await PrintJob.findById(req.params.id);
    if (!job) return res.status(404).json({ error: 'Job not found' });

    job.status = 'completed';
    job.paymentStatus = 'paid';
    job.completedAt = new Date();
    await job.save();

    await logAction('JOB_COMPLETED', `Completed ${job.tokenNumber} (₹${job.totalAmount})`);

    const io = req.app.get('io');
    if (io) {
      io.emit(`job_update_${job.tokenNumber}`, job);
      io.to('admin_room').emit('job_updated', job);
    }

    const settings = await ShopSettings.findOne();
    syncTelegramOrderStatus({ settings, job, statusText: `✅ Completed & Paid (₹${job.totalAmount})` });

    res.json(job);
  } catch (err) {
    res.status(500).json({ error: 'Failed to complete job' });
  }
});

// Reject job
router.patch('/jobs/:id/reject', requireAdmin, async (req, res) => {
  try {
    const job = await PrintJob.findById(req.params.id);
    if (!job) return res.status(404).json({ error: 'Job not found' });

    job.status = 'rejected';
    job.rejectionReason = req.body.reason || 'Rejected by admin';
    await job.save();

    await logAction('JOB_REJECTED', `Rejected ${job.tokenNumber}: ${job.rejectionReason}`);

    const io = req.app.get('io');
    if (io) {
      io.emit(`job_update_${job.tokenNumber}`, job);
      io.to('admin_room').emit('job_updated', job);
    }

    const settings = await ShopSettings.findOne();
    syncTelegramOrderStatus({ settings, job, statusText: `❌ Rejected on Dashboard` });

    res.json(job);
  } catch (err) {
    res.status(500).json({ error: 'Failed to reject job' });
  }
});

// Delete job and its files
router.delete('/jobs/:id', requireAdmin, async (req, res) => {
  try {
    const job = await PrintJob.findById(req.params.id);
    if (!job) return res.status(404).json({ error: 'Job not found' });

    for (const f of job.files) {
      await deleteFromStorage(f);
      if (f.filename) {
        const p = path.join(uploadDir, f.filename);
        if (fs.existsSync(p)) fs.unlinkSync(p);
      }
    }
    const settings = await ShopSettings.findOne();
    syncTelegramOrderStatus({ settings, job, statusText: `🗑️ Deleted on Dashboard` });
    await job.deleteOne();
    await logAction('JOB_DELETED', `Deleted ${job.tokenNumber}`);
    const io = req.app.get('io');
    if (io) io.to('admin_room').emit('job_deleted', { _id: job._id, tokenNumber: job.tokenNumber });
    res.json({ deleted: true });
  } catch (err) {
    res.status(500).json({ error: 'Failed to delete job' });
  }
});

// Dashboard & Analytics
router.get('/analytics', requireAdmin, async (req, res) => {
  try {
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);

    const sevenDaysAgo = new Date();
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 6);
    sevenDaysAgo.setHours(0, 0, 0, 0);

    const [allJobs, todayJobs] = await Promise.all([
      PrintJob.find({ createdAt: { $gte: sevenDaysAgo } }).lean(),
      PrintJob.find({ createdAt: { $gte: startOfToday } }).lean(),
    ]);

    const todayCompleted = todayJobs.filter((j) => j.status !== 'rejected');
    const todayPrintCount = todayCompleted.reduce(
      (sum, j) => sum + (j.pageCount || 1) * (j.copies || 1),
      0
    );
    const todayIncome = todayJobs
      .filter((j) => j.status === 'completed' || j.paymentStatus === 'paid')
      .reduce((sum, j) => sum + (j.totalAmount || 0), 0);

    const todayProjectedIncome = todayCompleted.reduce((sum, j) => sum + (j.totalAmount || 0), 0);
    const pendingCount = await PrintJob.countDocuments({ status: 'pending' });
    const totalCompletedCount = await PrintJob.countDocuments({ status: 'completed' });

    const bwJobs = todayCompleted.filter((j) => j.colorMode === 'bw').length;
    const colorJobs = todayCompleted.filter((j) => j.colorMode === 'color').length;

    const byType = {
      pdf: allJobs.filter((j) => j.printType === 'pdf' && j.status !== 'rejected').length,
      id_card: allJobs.filter((j) => j.printType === 'id_card' && j.status !== 'rejected').length,
      photo_grid: allJobs.filter((j) => j.printType === 'photo_grid' && j.status !== 'rejected').length,
    };

    const toLocalDateKey = (dt) => {
      const d = new Date(dt);
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      return `${y}-${m}-${day}`;
    };

    // Build 7-day chart array using local dates (avoids UTC midnight shift in IST)
    const dailyMap = {};
    for (let i = 0; i < 7; i++) {
      const d = new Date(sevenDaysAgo);
      d.setDate(d.getDate() + i);
      const key = toLocalDateKey(d);
      dailyMap[key] = { date: key, label: d.toLocaleDateString('en-IN', { weekday: 'short' }), jobs: 0, pages: 0, income: 0 };
    }
    for (const j of allJobs) {
      if (j.status === 'rejected') continue;
      const key = toLocalDateKey(j.createdAt);
      if (dailyMap[key]) {
        dailyMap[key].jobs += 1;
        dailyMap[key].pages += (j.pageCount || 1) * (j.copies || 1);
        dailyMap[key].income += j.totalAmount || 0;
      }
    }

    res.json({
      todayJobsCount: todayJobs.length,
      todayPrintPages: todayPrintCount,
      todayIncome,
      todayProjectedIncome,
      pendingCount,
      totalCompletedCount,
      bwJobs,
      colorJobs,
      byType,
      dailyChart: Object.values(dailyMap),
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to compute analytics' });
  }
});

// Coupons CRUD
router.get('/coupons', requireAdmin, async (req, res) => {
  const coupons = await Coupon.find().sort({ createdAt: -1 });
  res.json(coupons);
});

router.post('/coupons', requireAdmin, async (req, res) => {
  try {
    const coupon = await Coupon.create(req.body);
    await logAction('COUPON_CREATED', `Created coupon ${coupon.code}`);
    res.status(201).json(coupon);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.delete('/coupons/:id', requireAdmin, async (req, res) => {
  await Coupon.findByIdAndDelete(req.params.id);
  res.json({ deleted: true });
});

// Audit logs
router.get('/audit-logs', requireAdmin, async (req, res) => {
  const logs = await AuditLog.find().sort({ createdAt: -1 }).limit(50);
  res.json(logs);
});

// Storage & Database stats for Cleanup Page
router.get('/storage-stats', requireAdmin, async (req, res) => {
  try {
    const [totalJobs, completedJobs, rejectedJobs, pendingJobs, auditLogCount, jobsWithFiles] =
      await Promise.all([
        PrintJob.countDocuments(),
        PrintJob.countDocuments({ status: 'completed' }),
        PrintJob.countDocuments({ status: 'rejected' }),
        PrintJob.countDocuments({ status: 'pending' }),
        AuditLog.countDocuments(),
        PrintJob.find({ filesDeleted: false, 'files.0': { $exists: true } })
          .sort({ createdAt: -1 })
          .limit(200)
          .lean(),
      ]);

    let localDiskBytes = 0;
    let localFileCount = 0;
    if (fs.existsSync(uploadDir)) {
      for (const name of fs.readdirSync(uploadDir)) {
        const full = path.join(uploadDir, name);
        const stat = fs.statSync(full);
        if (stat.isFile()) {
          localDiskBytes += stat.size;
          localFileCount += 1;
        }
      }
    }

    const mappedJobsWithFiles = jobsWithFiles.map((j) => ({
      ...j,
      files: (j.files || []).map((f) => ({
        ...f,
        existsOnDisk:
          f.storage === 'cloudinary'
            ? true
            : Boolean(f.filename && fs.existsSync(path.join(uploadDir, f.filename))),
      })),
    }));

    res.json({
      db: {
        totalJobs,
        completedJobs,
        rejectedJobs,
        pendingJobs,
        auditLogCount,
      },
      storage: {
        localFileCount,
        localDiskMB: Number((localDiskBytes / (1024 * 1024)).toFixed(2)),
        jobsWithFilesCount: jobsWithFiles.length,
      },
      jobsWithFiles: mappedJobsWithFiles,
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to load storage stats' });
  }
});

// Delete only the uploaded files for a specific job (keeps job record for analytics)
router.post('/jobs/:id/delete-files', requireAdmin, async (req, res) => {
  try {
    const job = await PrintJob.findById(req.params.id);
    if (!job) return res.status(404).json({ error: 'Job not found' });

    for (const f of job.files) {
      await deleteFromStorage(f);
      if (f.filename) {
        const p = path.join(uploadDir, f.filename);
        if (fs.existsSync(p)) fs.unlinkSync(p);
      }
    }
    job.filesDeleted = true;
    job.composedA4Url = '';
    await job.save();
    await logAction('FILES_DELETED', `Deleted uploaded files for ${job.tokenNumber}`);
    res.json({ ok: true, job });
  } catch (err) {
    res.status(500).json({ error: 'Failed to delete job files' });
  }
});

// Clean database records (completed/rejected jobs, audit logs, or orphaned local files)
router.post('/cleanup-database', requireAdmin, async (req, res) => {
  try {
    const { mode = 'old_completed', days = 7 } = req.body;
    let deletedJobs = 0;
    let deletedLogs = 0;
    let deletedOrphans = 0;

    if (mode === 'all_completed_rejected' || mode === 'old_completed') {
      const filter = { status: { $in: ['completed', 'rejected'] } };
      if (mode === 'old_completed') {
        const cutoff = new Date(Date.now() - Number(days) * 24 * 3600 * 1000);
        filter.createdAt = { $lte: cutoff };
      }
      const targets = await PrintJob.find(filter);
      for (const job of targets) {
        for (const f of job.files) {
          await deleteFromStorage(f);
          if (f.filename) {
            const p = path.join(uploadDir, f.filename);
            if (fs.existsSync(p)) fs.unlinkSync(p);
          }
        }
      }
      const delRes = await PrintJob.deleteMany(filter);
      deletedJobs = delRes.deletedCount || 0;
    } else if (mode === 'audit_logs') {
      const delRes = await AuditLog.deleteMany({});
      deletedLogs = delRes.deletedCount || 0;
    } else if (mode === 'orphan_files') {
      const activeJobs = await PrintJob.find({}, 'files.filename').lean();
      const activeNames = new Set();
      activeJobs.forEach((j) => (j.files || []).forEach((f) => f.filename && activeNames.add(f.filename)));
      if (fs.existsSync(uploadDir)) {
        for (const name of fs.readdirSync(uploadDir)) {
          if (!activeNames.has(name)) {
            fs.unlinkSync(path.join(uploadDir, name));
            deletedOrphans += 1;
          }
        }
      }
    } else if (mode === 'full_reset') {
      const allJobs = await PrintJob.find();
      for (const job of allJobs) {
        for (const f of job.files) {
          await deleteFromStorage(f);
          if (f.filename) {
            const p = path.join(uploadDir, f.filename);
            if (fs.existsSync(p)) fs.unlinkSync(p);
          }
        }
      }
      deletedJobs = (await PrintJob.deleteMany({})).deletedCount || 0;
      deletedLogs = (await AuditLog.deleteMany({})).deletedCount || 0;
    }

    await logAction('DB_CLEANUP', `Mode=${mode}, jobs=${deletedJobs}, logs=${deletedLogs}, orphans=${deletedOrphans}`);
    res.json({ ok: true, deletedJobs, deletedLogs, deletedOrphans });
  } catch (err) {
    res.status(500).json({ error: 'Database cleanup failed' });
  }
});

// Test FamPay linked Gmail IMAP connection
router.post('/fampay/test', requireAdmin, async (req, res) => {
  try {
    const settings = await ShopSettings.findOne();
    const email = (req.body.fampayEmail || settings?.paymentGateway?.fampayEmail || '').trim();
    const rawPass = req.body.fampayAppPassword;
    const appPassword =
      rawPass && !rawPass.startsWith('*')
        ? rawPass.trim()
        : (settings?.paymentGateway?.fampayAppPassword || '').trim();

    if (!email || !appPassword) {
      return res.status(400).json({ error: 'Enter both FamPay Gmail and Google App Password first' });
    }
    const result = await testFamPayImap({ email, appPassword });
    res.json({ ok: true, totalMessages: result.totalMessages });
  } catch (err) {
    res.status(400).json({ error: `Gmail IMAP failed: ${err.message}` });
  }
});

// Test Telegram Bot notification
router.post('/telegram/test', requireAdmin, async (req, res) => {
  try {
    const settings = await ShopSettings.findOne();
    const rawToken = req.body.botToken;
    const botToken =
      rawToken && !rawToken.startsWith('*')
        ? rawToken.trim()
        : (settings?.telegram?.botToken || process.env.TELEGRAM_BOT_TOKEN || '').trim();
    const chatId = (req.body.chatId || settings?.telegram?.chatId || process.env.TELEGRAM_CHAT_ID || '').trim();

    if (!botToken || !chatId) {
      return res.status(400).json({ error: 'Please enter both Bot Token and Chat ID first' });
    }
    await sendTestTelegram({ botToken, chatId, shopName: settings?.shopName });
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err.message || 'Telegram test failed' });
  }
});

// Register Telegram Webhook for 1-Tap Approve/Reject buttons (requires HTTPS backend URL)
router.post('/telegram/set-webhook', requireAdmin, async (req, res) => {
  try {
    const settings = await ShopSettings.findOne();
    const botToken = (settings?.telegram?.botToken || process.env.TELEGRAM_BOT_TOKEN || '').trim();
    const backendUrl = (req.body.backendUrl || '').trim().replace(/\/$/, '');
    if (!botToken) return res.status(400).json({ error: 'Save your Telegram Bot Token first' });
    if (!backendUrl.startsWith('https://')) {
      return res.status(400).json({ error: 'HTTPS Render backend URL is required for Telegram webhook' });
    }
    const resp = await fetch(`https://api.telegram.org/bot${botToken}/setWebhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: `${backendUrl}/api/public/telegram/webhook` }),
    });
    const data = await resp.json();
    if (!data.ok) return res.status(400).json({ error: data.description || 'Failed to set webhook' });
    res.json({ ok: true, webhookUrl: `${backendUrl}/api/public/telegram/webhook` });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Privacy cleanup: delete files of completed/rejected jobs older than X hours
router.post('/cleanup-files', requireAdmin, async (req, res) => {
  try {
    const settings = await ShopSettings.findOne();
    const hours = req.body.hours ?? settings?.features?.autoDeleteHours ?? 24;
    const cutoff = new Date(Date.now() - hours * 3600 * 1000);
    const oldJobs = await PrintJob.find({
      status: { $in: ['completed', 'rejected'] },
      filesDeleted: false,
      createdAt: { $lte: cutoff },
    });

    let wipedCount = 0;
    for (const job of oldJobs) {
      for (const f of job.files) {
        await deleteFromStorage(f);
        if (f.filename) {
          const p = path.join(uploadDir, f.filename);
          if (fs.existsSync(p)) fs.unlinkSync(p);
        }
      }
      job.filesDeleted = true;
      await job.save();
      wipedCount += 1;
    }
    await logAction('PRIVACY_WIPE', `Wiped files for ${wipedCount} old jobs`);
    res.json({ wipedCount });
  } catch (err) {
    res.status(500).json({ error: 'Cleanup failed' });
  }
});

// Local Print Bridge registration (allows shop PC to push real OS printer names)
router.post('/bridge/printers', async (req, res) => {
  try {
    const bridgeKey = req.headers['x-bridge-key'];
    const expectedKey = process.env.PRINT_BRIDGE_KEY || 'qrprint_bridge_key';
    if (bridgeKey !== expectedKey) {
      return res.status(401).json({ error: 'Invalid bridge key' });
    }
    const { printers } = req.body;
    const settings = await ShopSettings.findOne();
    if (settings && Array.isArray(printers) && printers.length > 0) {
      settings.printer.availablePrinters = printers;
      // Auto-heal stale printer names that don't exist on this PC
      const fallback = printers[0];
      if (!printers.includes(settings.printer.selectedPrinter)) {
        settings.printer.selectedPrinter = fallback;
      }
      if (!printers.includes(settings.printer.bwPrinter)) {
        settings.printer.bwPrinter = fallback;
      }
      if (!printers.includes(settings.printer.colorPrinter)) {
        settings.printer.colorPrinter = fallback;
      }
      settings.printer.bridgeConnected = true;
      settings.printer.bridgeLastSeen = new Date();
      await settings.save();
    }
    res.json({ ok: true, selectedPrinter: settings?.printer?.selectedPrinter });
  } catch (err) {
    res.status(500).json({ error: 'Bridge registration failed' });
  }
});

// Disconnect / Reset bridge so Admin can use Browser Print on any PC
router.post('/bridge/disconnect', requireAdmin, async (req, res) => {
  try {
    const settings = await ShopSettings.findOne();
    if (settings) {
      settings.printer.bridgeConnected = false;
      await settings.save();
    }
    res.json({ ok: true, bridgeConnected: false });
  } catch (err) {
    res.status(500).json({ error: 'Failed to disconnect bridge' });
  }
});

// Poll pending approved jobs (for zero-install Windows PowerShell Connector)
router.get('/bridge/pending-jobs', async (req, res) => {
  try {
    const bridgeKey = req.headers['x-bridge-key'];
    const expectedKey = process.env.PRINT_BRIDGE_KEY || 'qrprint_bridge_key';
    if (bridgeKey !== expectedKey) {
      return res.status(401).json({ error: 'Invalid bridge key' });
    }
    const jobs = await PrintJob.find({
      status: 'approved',
      bridgePrinted: { $ne: true },
    })
      .sort({ approvedAt: 1 })
      .limit(10)
      .lean();

    const formatted = [];
    for (const j of jobs) {
      const composedIndices = [];
      (j.files || []).forEach((f, idx) => {
        if (f.role === 'a4_composed') composedIndices.push(idx);
      });
      const indicesToPrint = composedIndices.length > 0 ? composedIndices : [0];
      indicesToPrint.forEach((fileIdx, sheetNo) => {
        const pf = j.files?.[fileIdx];
        formatted.push({
          _id: j._id,
          tokenNumber:
            indicesToPrint.length > 1 ? `${j.tokenNumber}-S${sheetNo + 1}` : j.tokenNumber,
          printerName: j.printerUsed,
          copies: j.copies || 1,
          isPdf: Boolean(
            pf?.mimeType?.includes('pdf') || pf?.url?.toLowerCase().endsWith('.pdf')
          ),
          proxyPath: `/api/public/jobs/${j._id}/file/${fileIdx}`,
        });
      });
    }
    res.json({ jobs: formatted });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch pending bridge jobs' });
  }
});

// Acknowledge a job printed by the Windows Connector
router.post('/bridge/ack/:id', async (req, res) => {
  try {
    const bridgeKey = req.headers['x-bridge-key'];
    const expectedKey = process.env.PRINT_BRIDGE_KEY || 'qrprint_bridge_key';
    if (bridgeKey !== expectedKey) {
      return res.status(401).json({ error: 'Invalid bridge key' });
    }
    await PrintJob.findByIdAndUpdate(req.params.id, { bridgePrinted: true });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: 'Failed to acknowledge job' });
  }
});

module.exports = router;
