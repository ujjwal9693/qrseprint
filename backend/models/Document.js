const mongoose = require('mongoose');

const documentSchema = new mongoose.Schema(
  {
    originalFilename: { type: String, required: true },
    croppedUrl: { type: String, required: true },
    croppedPath: { type: String, default: '' },
    status: {
      type: String,
      enum: ['processed', 'confirmed', 'failed'],
      default: 'processed',
    },
    width: { type: Number, default: 0 },
    height: { type: Number, default: 0 },
    rotationApplied: { type: Number, default: 0 },
    method: { type: String, default: 'yolov8-seg' },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Document', documentSchema);
