const mongoose = require('mongoose');

const shopSettingsSchema = new mongoose.Schema(
  {
    shopCode: { type: String, required: true, unique: true, default: 'QRPRINT01' },
    shopName: { type: String, default: 'QR Se Print — Smart Print Hub' },
    proprietorName: { type: String, default: 'Shop Proprietor' },
    tagline: { type: String, default: 'Scan QR, Upload & Print in Seconds' },
    address: { type: String, default: 'Main Market, Shop No. 12' },
    phone: { type: String, default: '+91 98765 43210' },
    email: { type: String, default: 'contact@easyuverse.shop' },
    whatsappNumber: { type: String, default: '919876543210' },
    gstNumber: { type: String, default: '' },
    socialLinks: {
      instagram: { type: String, default: '' },
      facebook: { type: String, default: '' },
      youtube: { type: String, default: '' },
      twitter: { type: String, default: '' },
      website: { type: String, default: 'https://easyuverse.shop' },
    },
    footerCredit: {
      developerName: { type: String, default: 'EasyUVerse Shop' },
      developerUrl: { type: String, default: 'https://easyuverse.shop' },
      showDeveloperCredit: { type: Boolean, default: true },
    },
    adsense: {
      enabled: { type: Boolean, default: false },
      publisherId: { type: String, default: '' },
    },
    telegram: {
      enabled: { type: Boolean, default: false },
      botToken: { type: String, default: '' },
      chatId: { type: String, default: '' },
    },
    announcement: {
      type: String,
      default: 'Aadhaar & ID Card Auto-Crop to exact A4 size available!',
    },
    isOpen: { type: Boolean, default: true },
    openHours: { type: String, default: '09:00 AM - 09:00 PM' },
    closedMessage: {
      type: String,
      default: 'Shop is currently closed. Please check back during working hours.',
    },
    theme: {
      primaryColor: { type: String, default: '#4f46e5' },
      accentColor: { type: String, default: '#06b6d4' },
      heroTitle: { type: String, default: 'Instant Smart Printing' },
      heroSubtitle: {
        type: String,
        default: 'Upload PDFs or ID Cards. AI auto-crops to exact Aadhaar size on A4.',
      },
      footerNote: { type: String, default: 'Files auto-deleted after printing for your privacy.' },
      defaultLang: { type: String, enum: ['en', 'hi'], default: 'en' },
    },
    pricing: {
      bwPerPage: { type: Number, default: 10 },
      colorPerPage: { type: Number, default: 20 },
      idCardSheetBw: { type: Number, default: 20 },
      idCardSheetColor: { type: Number, default: 40 },
      laminationFee: { type: Number, default: 20 },
      spiralBindingFee: { type: Number, default: 40 },
      urgentPriorityFee: { type: Number, default: 15 },
      bulkDiscountMinPages: { type: Number, default: 20 },
      bulkDiscountPercent: { type: Number, default: 10 },
    },
    features: {
      enablePdfPrint: { type: Boolean, default: true },
      enableIdCardPrint: { type: Boolean, default: true },
      enablePhotoGridPrint: { type: Boolean, default: true },
      enableLamination: { type: Boolean, default: true },
      enableBinding: { type: Boolean, default: true },
      enableUrgentQueue: { type: Boolean, default: true },
      requireCustomerPhone: { type: Boolean, default: false },
      autoDeleteHours: { type: Number, default: 24 },
      allowCoupons: { type: Boolean, default: true },
    },
    paymentGateway: {
      cashEnabled: { type: Boolean, default: true },
      onlineEnabled: { type: Boolean, default: false },
      provider: {
        type: String,
        enum: ['fampay', 'razorpay', 'phonepe', 'upi', 'stripe'],
        default: 'fampay',
      },
      upiId: { type: String, default: '' },
      merchantName: { type: String, default: 'QR Se Print' },
      fampayEmail: { type: String, default: '' },
      fampayAppPassword: { type: String, default: '' },
      apiKey: { type: String, default: '' },
      apiSecret: { type: String, default: '' },
      onlineComingSoonMessage: {
        type: String,
        default: 'Online payment is temporarily unavailable. Cash at counter is selected by default.',
      },
    },
    printer: {
      selectedPrinter: { type: String, default: 'Default System Printer' },
      bwPrinter: { type: String, default: 'HP LaserJet Pro (B&W)' },
      colorPrinter: { type: String, default: 'Epson EcoTank L3250 (Color)' },
      passportPrinter: { type: String, default: 'Canon PIXMA G3010 (Photo/ID)' },
      availablePrinters: {
        type: [String],
        default: [
          'Default System Printer',
          'HP LaserJet Pro (B&W)',
          'Epson EcoTank L3250 (Color)',
          'Canon PIXMA G3010 (Photo/ID)',
        ],
      },
      paperSize: { type: String, default: 'A4' },
      printQuality: { type: String, enum: ['draft', 'normal', 'high'], default: 'high' },
      autoPrintOnApprove: { type: Boolean, default: true },
      bridgeConnected: { type: Boolean, default: false },
      bridgeLastSeen: { type: Date, default: null },
    },
    adminCredentials: {
      username: { type: String, default: 'admin' },
      passwordHash: { type: String, required: true },
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model('ShopSettings', shopSettingsSchema);
