const axios = require('axios');
const FormData = require('form-data');
const fs = require('fs');
const path = require('path');
const { v4: uuidv4 } = require('uuid');
const Document = require('../models/Document');
const { uploadDir } = require('../middleware/upload');

const croppedDir = path.join(uploadDir, 'cropped');
if (!fs.existsSync(croppedDir)) {
  fs.mkdirSync(croppedDir, { recursive: true });
}

const AI_SERVICE_URL = (process.env.AI_SERVICE_URL || 'http://localhost:8000').replace(/\/$/, '');

async function cropDocumentWithAI(req, res) {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'Please upload an image file (JPG, PNG, WEBP)' });
    }

    const enhance = req.body.enhance !== 'false';
    const side = req.body.side === 'back' ? 'back' : 'front';
    const cardPreset = req.body.cardPreset || 'aadhaar';
    const form = new FormData();
    form.append('file', req.file.buffer, {
      filename: req.file.originalname || 'document.jpg',
      contentType: req.file.mimetype || 'image/jpeg',
    });
    form.append('enhance', String(enhance));
    form.append('side', side);
    form.append('card_preset', cardPreset);

    let aiResp;
    try {
      aiResp = await axios.post(`${AI_SERVICE_URL}/api/crop-document`, form, {
        headers: form.getHeaders(),
        timeout: 15000,
        maxContentLength: Infinity,
        maxBodyLength: Infinity,
      });
    } catch (aiErr) {
      // Graceful fallback signal when Python AI microservice is not running
      return res.json({
        ok: false,
        aiServiceAvailable: false,
        fallback: 'client',
        message: 'AI microservice unreachable; using browser CV fallback.',
      });
    }

    const { image_base64, width, height, rotation_applied, method } = aiResp.data;
    if (!image_base64) {
      return res.status(502).json({ error: 'AI microservice returned empty image' });
    }

    const outFilename = `cropped-${Date.now()}-${uuidv4().slice(0, 8)}.jpg`;
    const outPath = path.join(croppedDir, outFilename);
    fs.writeFileSync(outPath, Buffer.from(image_base64, 'base64'));

    const croppedUrl = `/uploads/cropped/${outFilename}`;
    const doc = await Document.create({
      originalFilename: req.file.originalname || 'document.jpg',
      croppedUrl,
      croppedPath: outPath,
      status: 'processed',
      width: width || 0,
      height: height || 0,
      rotationApplied: rotation_applied || 0,
      method: method || 'yolov8-seg',
    });

    return res.json({
      ok: true,
      aiServiceAvailable: true,
      documentId: doc._id,
      croppedUrl,
      imageBase64: image_base64,
      width,
      height,
      rotationApplied: rotation_applied,
      method,
    });
  } catch (err) {
    console.error('cropDocumentWithAI error:', err.message);
    return res.status(500).json({ error: err.message || 'Document crop failed' });
  }
}

async function listCroppedDocuments(req, res) {
  try {
    const docs = await Document.find().sort({ createdAt: -1 }).limit(50).lean();
    res.json(docs);
  } catch (err) {
    res.status(500).json({ error: 'Failed to list cropped documents' });
  }
}

module.exports = { cropDocumentWithAI, listCroppedDocuments };
