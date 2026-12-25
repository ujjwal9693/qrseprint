/**
 * QR Se Print — Local Print Bridge
 * Connects shop PC printers to the backend so jobs print silently without browser dialogs.
 */
const { io } = require('socket.io-client');
const axios = require('axios');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { PDFDocument } = require('pdf-lib');
const { getPrinters, print } = require('pdf-to-printer');

const BACKEND_URL = (process.env.BACKEND_URL || 'http://localhost:5000').replace(/\/$/, '');
const BRIDGE_KEY = process.env.PRINT_BRIDGE_KEY || 'qrprint_bridge_key';

let installedPrinterNames = [];

async function registerPrinters() {
  try {
    const printers = await getPrinters();
    installedPrinterNames = printers.map((p) => p.name);
    if (installedPrinterNames.length > 0) {
      await axios.post(
        `${BACKEND_URL}/api/admin/bridge/printers`,
        { printers: installedPrinterNames },
        { headers: { 'x-bridge-key': BRIDGE_KEY } }
      );
      console.log('Registered local printers with backend:', installedPrinterNames);
    }
  } catch (err) {
    console.warn('Could not register printers:', err.message);
  }
}

async function imageBufferToA4Pdf(imgBuffer, isPng) {
  const pdfDoc = await PDFDocument.create();
  const page = pdfDoc.addPage([595.28, 841.89]); // A4 in points
  const embedded = isPng
    ? await pdfDoc.embedPng(imgBuffer)
    : await pdfDoc.embedJpg(imgBuffer);
  page.drawImage(embedded, {
    x: 0,
    y: 0,
    width: 595.28,
    height: 841.89,
  });
  return Buffer.from(await pdfDoc.save());
}

const socket = io(BACKEND_URL);

socket.on('connect', () => {
  console.log('Connected to QR Se Print backend:', BACKEND_URL);
  socket.emit('join_print_bridge', BRIDGE_KEY);
  registerPrinters();
});

socket.on('print_bridge_dispatch', async (job) => {
  console.log(`Received print job ${job.tokenNumber} for printer: ${job.printerName}`);
  try {
    const targetPath = job.proxyPath || job.composedA4Url || job.files?.[0]?.url;
    if (!targetPath) return;

    const fullUrl = targetPath.startsWith('http') ? targetPath : `${BACKEND_URL}${targetPath}`;
    const response = await axios.get(fullUrl, { responseType: 'arraybuffer' });
    const contentType = (response.headers['content-type'] || '').toLowerCase();
    const isPdf = contentType.includes('pdf') || fullUrl.toLowerCase().endsWith('.pdf');

    let pdfPath;
    if (isPdf) {
      pdfPath = path.join(os.tmpdir(), `qrprint-${job.tokenNumber}.pdf`);
      fs.writeFileSync(pdfPath, response.data);
    } else {
      const isPng = contentType.includes('png') || fullUrl.toLowerCase().endsWith('.png');
      const pdfBytes = await imageBufferToA4Pdf(response.data, isPng);
      pdfPath = path.join(os.tmpdir(), `qrprint-${job.tokenNumber}.pdf`);
      fs.writeFileSync(pdfPath, pdfBytes);
    }

    // Use requested printer only if it actually exists on this PC; otherwise fall back to OS default
    const printerExists = installedPrinterNames.includes(job.printerName);
    if (!printerExists) {
      console.warn(
        `Printer "${job.printerName}" not found on this PC. Falling back to system default printer.`
      );
    }

    await print(pdfPath, {
      printer: printerExists ? job.printerName : undefined,
      copies: job.copies || 1,
    });
    console.log(`Printed ${job.tokenNumber} successfully!`);
  } catch (err) {
    console.error(`Failed to print ${job.tokenNumber}:`, err.message);
  }
});
