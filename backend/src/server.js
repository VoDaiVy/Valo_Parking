const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const path = require('path');
const dotenv = require('dotenv');
const { createCorsOptions } = require('./config/cors');
const connectDB = require('./config/db');
const errorHandler = require('./middlewares/errorHandler');
const { setupNotificationSocket } = require('./sockets/notificationSocket');
const { startScheduler } = require('./services/parkingScheduler');
const { seedRules } = require('./seeds/notificationRuleSeeder');

// Load env variables
dotenv.config({ path: path.resolve(__dirname, '../.env') });
dotenv.config();

const { generalApiLimiter } = require('./middlewares/rateLimiter');

// Import routes
const authRoutes = require('./routes/authRoutes');
const profileRoutes = require('./routes/profileRoutes');
const serviceRoutes = require('./routes/serviceRoutes');
const ticketPackageRoutes = require('./routes/ticketPackageRoutes');
const subscriptionRoutes = require('./routes/subscriptionRoutes');
const policyRoutes = require('./routes/policyRoutes');

// Initialize express app
const app = express();
// Trust the first reverse proxy hop (Render/Vercel/Nginx) so req.ip reflects the real client IP
app.set('trust proxy', 1);
const httpServer = http.createServer(app);

// CORS configuration
const corsOptions = createCorsOptions();
app.use(cors(corsOptions));

// Body parser
app.use(express.json({ limit: '25mb' }));
app.use(express.urlencoded({ extended: true }));

// Cookie parser
app.use(cookieParser());

// Health check route
app.get('/api/health', (req, res) => {
  res.status(200).json({
    success: true,
    message: 'VALO PARKING API is running',
    timestamp: new Date().toISOString(),
  });
});

// Apply general API rate limiter
app.use('/api', generalApiLimiter);

// Mount routes
app.use('/api/feedbacks', require('./routes/publicFeedbackRoutes'));
app.use("/api/auth", authRoutes);
app.use("/api/profile", profileRoutes);
app.use("/api/wallet", require("./routes/walletRoutes"));
app.use("/api/users", require("./routes/userRoutes"));
app.use("/api/ai", require("./routes/aiRoutes"));
app.use('/api/ai-copilot', require('./routes/aiCopilotRoutes'));
app.use("/api/vehicles", require("./routes/vehicleRoutes"));
app.use("/api/admin", require("./routes/adminRoutes"));
app.use("/api/policies", policyRoutes);
app.use('/api', serviceRoutes);
app.use('/api/ticket-packages', ticketPackageRoutes);
app.post('/api/payments/payos/webhook', require('./controllers/subscriptionController').handlePaymentWebhook);
app.use('/api/subscriptions', subscriptionRoutes);
app.use('/api/membership-services', require('./routes/membershipServiceRoutes'));
app.use('/api/loyalty', require('./routes/loyaltyRoutes'));
app.use('/api/staff/parking-monitor', require('./routes/staffParkingMonitorRoutes'));
app.use("/api/staff", require("./routes/staffRoutes"));
app.use("/api/sessions", require("./routes/sessionRoutes"));
app.use("/api/parking-floors", require("./routes/parkingFloorRoutes"));
app.use("/api/maintenance", require("./routes/maintenanceRoutes"));
app.use("/api/notifications", require("./routes/notificationRoutes"));
app.use("/api/bookings", require("./routes/bookingRoutes"));
app.use("/api/qr", require("./routes/qrRoutes"));
app.use('/api/kiosk-devices', require('./routes/kioskDeviceRoutes'));
app.use('/api/parking-passes', require('./routes/parkingPassRoutes'));
app.use('/api/telegram', require('./routes/telegramRoutes'));
app.use("/api/violations", require("./routes/violationRoutes"));
app.use('/api/violation-incidents', require('./routes/violationIncidentRoutes'));
app.use("/api/revenue", require("./routes/revenueRoutes"));
app.use("/api/statistics", require("./routes/statisticsRoutes"));
app.use("/api/iot", require("./routes/iotRoutes").router);
app.use("/api", require("./routes/bookingTransferRoutes"));
app.use("/api", require("./routes/membershipEntitlementTransferRoutes"));
app.use("/api", require("./routes/contractRoutes"));

// 404 handler
app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: `Route ${req.originalUrl} not found`,
  });
});

// Global error handler
app.use(errorHandler);

// Start server
const PORT = process.env.PORT || 5001;

const startServer = async () => {
  try {
    // Connect to MongoDB
    await connectDB();
    await require('./services/parkingInfrastructure').assertParkingInfrastructure();
    try {
      const imported = await require('./services/legacyStaffIncidentService').importLegacyStaffIncidents();
      if (imported) console.log(`[Issue reports] Imported ${imported} legacy Staff reports.`);
    } catch (error) {
      console.error('[Issue reports] Legacy import failed:', error.message);
    }

    // Setup Socket.IO
    const io = new Server(httpServer, {
      cors: corsOptions,
    });

    // Attach io to app so controllers/services can access it
    app.set('io', io);

    // Theo dõi trạng thái Staff đang mở Camera Gate Control (dùng để mở khóa Kiosk In/Out)
    const STAFF_CAMERA_TTL_MS = 15000;
    const activeStaffCameras = new Map();

    const getKioskGateStatus = () => {
      const now = Date.now();
      for (const [sid, info] of activeStaffCameras.entries()) {
        if (now - info.lastHeartbeatAt > STAFF_CAMERA_TTL_MS) {
          activeStaffCameras.delete(sid);
        }
      }
      return {
        unlocked: activeStaffCameras.size > 0,
        activeStaffCount: activeStaffCameras.size,
      };
    };

    app.set('getKioskGateStatus', getKioskGateStatus);

    let lastBroadcastUnlocked = false;
    const broadcastKioskGateStatusIfChanged = (force = false) => {
      const status = getKioskGateStatus();
      if (force || status.unlocked !== lastBroadcastUnlocked) {
        lastBroadcastUnlocked = status.unlocked;
        io.emit('kiosk:gate_status', status);
      }
    };

    setInterval(() => {
      broadcastKioskGateStatusIfChanged(false);
    }, 5000);

    // Lắng nghe stream frame trực tiếp qua Socket từ PC sang Kiosk tablet (siêu nhẹ, không tốn HTTP overhead)
    io.on('connection', (socket) => {
      socket.on('staff:camera_heartbeat', (data) => {
        const role = String(data?.role || '').toLowerCase();
        if (!data?.userId || !['staff', 'admin'].includes(role)) return;
        activeStaffCameras.set(socket.id, {
          userId: String(data.userId),
          role,
          lastHeartbeatAt: Date.now(),
        });
        broadcastKioskGateStatusIfChanged(false);
      });

      socket.on('staff:camera_stopped', () => {
        if (activeStaffCameras.delete(socket.id)) {
          broadcastKioskGateStatusIfChanged(false);
        }
      });

      socket.on('disconnect', () => {
        if (activeStaffCameras.delete(socket.id)) {
          broadcastKioskGateStatusIfChanged(false);
        }
      });

      socket.on('gate:stream_frame', (data) => {
        // Broadcast frame này ngay lập tức cho các tablet đang kết nối
        socket.broadcast.emit('gate:live_frame', data);
      });

      socket.on('gate:auto_scan_changed', (data) => {
        socket.broadcast.emit('gate:auto_scan_status', data);
      });

      socket.on('kiosk:slot_hold_changed', (data) => {
        if (data?.type === 'HOLD_CREATED') {
          socket.broadcast.emit('booking:hold_created', data);
        } else if (data?.type === 'HOLD_RELEASED') {
          socket.broadcast.emit('booking:hold_released', data);
        }
        socket.broadcast.emit('parking:slots_updated');
      });

      socket.on('kiosk:returned_home', (data) => {
        socket.broadcast.emit('kiosk:returned_home', data);
      });

      socket.on('kiosk:passage_timeout_alert', (data) => {
        socket.broadcast.emit('kiosk:passage_timeout_alert', data);
      });
    });

    // Setup notification socket handlers
    const { onlineUsers } = setupNotificationSocket(io);
    app.set('onlineUsers', onlineUsers);

    httpServer.listen(PORT, () => {
      console.log(`🚀 VALO PARKING API Server running on port ${PORT}`);
      console.log(`📍 Environment: ${process.env.NODE_ENV || 'development'}`);
      console.log(`🔗 Health check: http://localhost:${PORT}/api/health`);
      console.log(`🔌 Socket.IO ready`);

      // Start parking session scheduler
      startScheduler(app);
      const violationWorker = require('./services/violationIncidentWorker');
      violationWorker.startViolationIncidentWorker(app);
      const stopTelegramWorker = require('./services/telegramWorker').startTelegramWorker();
      let isShuttingDown = false;
      const stopOnShutdown = () => {
        if (isShuttingDown) return;
        isShuttingDown = true;
        violationWorker.stopViolationIncidentWorker();
        try {
          stopTelegramWorker();
        } catch {
          // Ignore worker stop errors on exit.
        }
        try {
          io.close();
        } catch {
          // Ignore socket server close errors on exit.
        }
        httpServer.close(() => {
          process.exit(0);
        });
        // Force exit if keep-alive connections prevent httpServer.close from finishing promptly.
        setTimeout(() => process.exit(0), 1500).unref();
      };
      process.once('SIGTERM', stopOnShutdown);
      process.once('SIGINT', stopOnShutdown);
      require('./services/aiCopilot/monitor').startMonitor(app);
      require('./services/aiCopilot/floorFullMonitor').startFloorMonitor(app);
      require('./services/aiCopilot/sessionOverdueMonitor').startSessionOverdueMonitor(app);
      require('./services/aiCopilot/refundCompletedMonitor').startRefundMonitor(app);

      // Seed default notification rules (upsert, won't overwrite existing)
      seedRules().catch(err => {
        console.error('⚠️ Auto-seed notification rules failed:', err.message);
      });
    });
  } catch (error) {
    console.error('❌ Failed to start server:', error.message);
    process.exit(1);
  }
};

startServer();
// Forced restart for nodemon
