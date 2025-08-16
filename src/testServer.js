const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const { createServer } = require('http');
const { Server } = require('socket.io');
const { connectTestDB } = require('./database/testConnection');
const { connectRedis } = require('./redis/connection');
const logger = require('./utils/logger');
const testAuthRoutes = require('./routes/testAuth');
const testBookingRoutes = require('./routes/testBookings');
const testHealthRoutes = require('./routes/testHealth');
const { authenticateToken } = require('./middleware/testAuth');
const { startReminderJob } = require('./jobs/reminderJob');

const app = express();
const server = createServer(app);
const io = new Server(server, {
  cors: {
    origin: process.env.CORS_ORIGIN || "*",
    methods: ["GET", "POST"]
  }
});

// Make io available to routes
app.set('io', io);

// Security middleware
app.use(helmet());
app.use(cors());

// Body parsing middleware
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));

// Routes
app.use('/api/auth', testAuthRoutes);
app.use('/api/bookings', testBookingRoutes);
app.use('/api/health', testHealthRoutes);

// WebSocket connection handling
io.on('connection', (socket) => {
  logger.info(`Client connected: ${socket.id}`);
  
  socket.on('join-room', (room) => {
    socket.join(room);
    logger.info(`Client ${socket.id} joined room: ${room}`);
  });
  
  socket.on('disconnect', () => {
    logger.info(`Client disconnected: ${socket.id}`);
  });
});

// Error handling middleware (must be last)
app.use((err, req, res, next) => {
  logger.error('Unhandled error:', err);
  res.status(500).json({ error: 'Internal server error' });
});

// 404 handler
app.use('*', (req, res) => {
  res.status(404).json({ error: 'Route not found' });
});

// Start server function
const startTestServer = async () => {
  try {
    // Connect to test database
    await connectTestDB();
    
    // Connect to Redis
    await connectRedis();
    
    // Start background jobs
    startReminderJob();
    
    const PORT = process.env.PORT || 3003;
    server.listen(PORT, () => {
      logger.info(`Test server running on port ${PORT}`);
    });
    
    return server;
  } catch (error) {
    logger.error('Failed to start test server:', error);
    throw error;
  }
};

// Graceful shutdown
process.on('SIGTERM', () => {
  logger.info('SIGTERM received, shutting down gracefully');
  server.close(() => {
    logger.info('Test server closed');
    process.exit(0);
  });
});

process.on('SIGINT', () => {
  logger.info('SIGINT received, shutting down gracefully');
  server.close(() => {
    logger.info('Test server closed');
    process.exit(0);
  });
});

module.exports = { app, server, startTestServer };