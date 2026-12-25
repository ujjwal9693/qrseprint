const cloudinary = require('cloudinary').v2;
const fs = require('fs');

function isCloudinaryConfigured() {
  return Boolean(
    process.env.CLOUDINARY_CLOUD_NAME &&
      process.env.CLOUDINARY_API_KEY &&
      process.env.CLOUDINARY_API_SECRET &&
      !process.env.CLOUDINARY_CLOUD_NAME.includes('your_')
  );
}

if (isCloudinaryConfigured()) {
  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
  });
}

async function uploadToStorage(file) {
  if (!isCloudinaryConfigured()) {
    return {
      url: `/uploads/${file.filename}`,
      publicId: '',
      storage: 'local',
    };
  }

  const isPdf = file.mimetype === 'application/pdf';
  const result = await cloudinary.uploader.upload(file.path, {
    folder: 'qrseprint_uploads',
    resource_type: isPdf ? 'raw' : 'image',
    use_filename: true,
    unique_filename: true,
  });

  // Clean up local temp file after successful Cloudinary upload
  if (fs.existsSync(file.path)) {
    fs.unlinkSync(file.path);
  }

  return {
    url: result.secure_url,
    publicId: result.public_id,
    storage: 'cloudinary',
    resourceType: isPdf ? 'raw' : 'image',
  };
}

async function deleteFromStorage(fileDoc) {
  if (fileDoc.publicId && isCloudinaryConfigured()) {
    try {
      await cloudinary.uploader.destroy(fileDoc.publicId, {
        resource_type: fileDoc.mimeType === 'application/pdf' ? 'raw' : 'image',
      });
    } catch (err) {
      console.warn('Cloudinary delete warning:', err.message);
    }
  }
}

function getSignedFileUrl(fileDoc) {
  if (!fileDoc?.publicId || !isCloudinaryConfigured()) {
    return fileDoc?.url || '';
  }
  const isPdf = fileDoc.mimeType === 'application/pdf';
  const ext = isPdf ? 'pdf' : (fileDoc.url?.split('.').pop()?.split('?')[0] || 'png');
  return cloudinary.utils.private_download_url(fileDoc.publicId, ext, {
    resource_type: isPdf ? 'raw' : 'image',
    expires_at: Math.floor(Date.now() / 1000) + 3600,
  });
}

module.exports = { isCloudinaryConfigured, uploadToStorage, deleteFromStorage, getSignedFileUrl };
