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

const AI_SERVICE_URL = (process.env.AI_SERVICE_URL || 'http://localhost:8010').replace(/\/$/, '');

async function cropDocumentWithAI(req, res) {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'Please upload an image file (JPG, PNG, WEBP)' });
    }

    const enhance = req.body.enhance !== 'false';
    const form = new FormData();
    form.append('file', req.file.buffer, {
      filename: req.file.originalname || 'document.jpg',
      contentType: req.file.mimetype || 'image/jpeg',
    });
    form.append('clean', String(enhance));
    if (req.body.corners) {
      form.append('corners', typeof req.body.corners === 'string' ? req.body.corners : JSON.stringify(req.body.corners));
    }

    let aiResp;
    try {
      aiResp = await axios.post(`${AI_SERVICE_URL}/vision/card-crop`, form, {
        headers: form.getHeaders(),
        timeout: 25000,
        maxContentLength: Infinity,
        maxBodyLength: Infinity,
      });
    } catch (aiErr) {
      console.warn('Python vision service unreachable:', aiErr.message);
      // Graceful fallback signal when Python AI microservice is not running
      return res.json({
        ok: false,
        aiServiceAvailable: false,
        fallback: 'client',
        message: 'AI microservice unreachable; using browser CV fallback.',
      });
    }

    const { imageBase64, width, height, method, corners, confidence } = aiResp.data;
    if (!imageBase64) {
      return res.status(502).json({ error: 'AI microservice returned empty image' });
    }

    const outFilename = `cropped-${Date.now()}-${uuidv4().slice(0, 8)}.png`;
    const outPath = path.join(croppedDir, outFilename);
    fs.writeFileSync(outPath, Buffer.from(imageBase64, 'base64'));

    const croppedUrl = `/uploads/cropped/${outFilename}`;
    const doc = await Document.create({
      originalFilename: req.file.originalname || 'document.jpg',
      croppedUrl,
      croppedPath: outPath,
      status: 'processed',
      width: width || 0,
      height: height || 0,
      rotationApplied: 0,
      method: method || 'vision-card-crop',
    });

    return res.json({
      ok: true,
      aiServiceAvailable: true,
      documentId: doc._id,
      croppedUrl,
      imageBase64,
      width,
      height,
      corners,
      confidence,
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
