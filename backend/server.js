require('dotenv').config();
const express = require('express');
const http = require('http');
const cors = require('cors');
const mongoose = require('mongoose');
const { Server } = require('socket.io');
const path = require('path');

const publicRoutes = require('./routes/publicRoutes');
const adminRoutes = require('./routes/adminRoutes');
const documentRoutes = require('./routes/documentRoutes');
const { seedDefaults } = require('./utils/seed');
const { uploadDir } = require('./middleware/upload');

const app = express();
const server = http.createServer(app);

const allowedOrigins = (process.env.CORS_ORIGINS || 'http://localhost:5173,http://localhost:3000')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

const corsOptions = {
  origin: (origin, callback) => {
    if (!origin || allowedOrigins.includes('*') || allowedOrigins.includes(origin)) {
      callback(null, true);
    } else {
      callback(null, true); // Permissive for Vercel preview URLs; tighten in prod if needed
    }
  },
  credentials: true,
};

app.use(cors(corsOptions));
app.use(express.json({ limit: '15mb' }));
app.use(express.urlencoded({ extended: true, limit: '15mb' }));

// Serve uploaded files statically (return clean 404 JSON if missing after restart)
app.use('/uploads', express.static(uploadDir), (req, res) => {
  res.status(404).json({ error: 'Uploaded file not found (expired or wiped on server restart)' });
});

const io = new Server(server, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'],
  },
});

app.set('io', io);

io.on('connection', (socket) => {
  socket.on('join_admin', () => {
    socket.join('admin_room');
  });
  socket.on('join_print_bridge', (key) => {
    const expected = process.env.PRINT_BRIDGE_KEY || 'qrprint_bridge_key';
    if (key === expected) {
      socket.join('print_bridge_room');
    }
  });
});

const { isCloudinaryConfigured } = require('./utils/cloudinaryStorage');

const healthHandler = (req, res) => {
  res.status(200).json({
    ok: true,
    status: 'alive',
    service: 'qrseprint-backend',
    uptimeSeconds: Math.round(process.uptime()),
    dbConnected: mongoose.connection.readyState === 1,
    cloudinaryConfigured: isCloudinaryConfigured(),
    timestamp: new Date().toISOString(),
  });
};

app.get('/api/health', healthHandler);
app.get('/health', healthHandler);
app.get('/ping', healthHandler);

app.use('/api/public', publicRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/documents', documentRoutes);

// Global error handler
app.use((err, req, res, next) => {
  console.error('Unhandled error:', err);
  res.status(err.status || 500).json({ error: err.message || 'Internal Server Error' });
});

const PORT = process.env.PORT || 5000;
const MONGO_URI = process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/qrseprint';

mongoose
  .connect(MONGO_URI)
  .then(async () => {
    console.log('Connected to MongoDB');
    await seedDefaults();
    server.listen(PORT, () => {
      console.log(`QR Se Print Backend running on port ${PORT}`);
    });
  })
  .catch((err) => {
    console.error('MongoDB connection error:', err.message);
    process.exit(1);
  });
