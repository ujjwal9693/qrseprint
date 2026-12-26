const mongoose = require('mongoose');

const fileSchema = new mongoose.Schema(
  {
    originalName: String,
    filename: String,
    mimeType: String,
    size: Number,
    url: String,
    publicId: { type: String, default: '' },
    storage: { type: String, enum: ['local', 'cloudinary'], default: 'local' },
    role: { type: String, enum: ['document', 'front', 'back', 'a4_composed'], default: 'document' },
  },
  { _id: false }
);

const printJobSchema = new mongoose.Schema(
  {
    tokenNumber: { type: String, required: true, unique: true },
    shopCode: { type: String, required: true, default: 'QRPRINT01' },
    customerName: { type: String, default: 'Walk-in Customer' },
    customerPhone: { type: String, default: '' },
    notes: { type: String, default: '' },
    printType: {
      type: String,
      enum: ['pdf', 'id_card', 'photo_grid'],
      required: true,
    },
    cardPreset: {
      type: String,
      enum: ['aadhaar', 'pan', 'voter', 'driving', 'custom', 'none'],
      default: 'none',
    },
    colorMode: { type: String, enum: ['bw', 'color'], default: 'bw' },
    copies: { type: Number, default: 1, min: 1, max: 100 },
    pageCount: { type: Number, default: 1, min: 1 },
    pageRange: { type: String, default: 'all' },
    duplex: { type: Boolean, default: false },
    addOns: {
      lamination: { type: Boolean, default: false },
      binding: { type: Boolean, default: false },
      urgent: { type: Boolean, default: false },
    },
    couponCode: { type: String, default: '' },
    discountAmount: { type: Number, default: 0 },
    totalAmount: { type: Number, required: true },
    paymentMethod: { type: String, enum: ['cash', 'online'], default: 'cash' },
    paymentStatus: { type: String, enum: ['pending', 'paid'], default: 'pending' },
    paymentRef: { type: String, default: '' },
    matchedTransactionId: { type: String, default: '' },
    matchedUtr: { type: String, default: '' },
    paidAt: { type: Date },
    status: {
      type: String,
      enum: ['pending', 'approved', 'printing', 'completed', 'rejected'],
      default: 'pending',
    },
    rejectionReason: { type: String, default: '' },
    adminNote: { type: String, default: '' },
    rating: { type: Number, min: 1, max: 5 },
    feedbackText: { type: String, default: '' },
    bulkDiscountAmount: { type: Number, default: 0 },
    files: [fileSchema],
    composedA4Url: { type: String, default: '' },
    printerUsed: { type: String, default: '' },
    bridgePrinted: { type: Boolean, default: false },
    approvedAt: { type: Date },
    completedAt: { type: Date },
    filesDeleted: { type: Boolean, default: false },
    telegramChatId: { type: String, default: '' },
    telegramMessageId: { type: Number, default: null },
  },
  { timestamps: true }
);

module.exports = mongoose.model('PrintJob', printJobSchema);
