const express = require('express');
const multer = require('multer');
const { cropDocumentWithAI, listCroppedDocuments } = require('../controllers/documentController');

const router = express.Router();

const memoryUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);
    if (allowed.has(file.mimetype)) cb(null, true);
    else cb(new Error('Only JPG, PNG, and WEBP images are allowed'), false);
  },
});

router.post('/crop', memoryUpload.single('file'), cropDocumentWithAI);
router.get('/', listCroppedDocuments);

module.exports = router;
