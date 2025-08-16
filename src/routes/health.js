const express = require('express');
const { query } = require('../database/connection');
const { getRedisClient } = require('../redis/connection');
const logger = require('../utils/logger');

const router = express.Router();

// Basic health check
router.get('/', async (req, res) => {
  try {
    const health = {
      status: 'healthy',
      timestamp: new Date().toISOString(),
      uptime: process.uptime(),
      version: process.env.npm_package_version || '1.0.0',
      environment: process.env.NODE_ENV || 'development'
    };

    res.json(health);
  } catch (error) {
    logger.error('Health check error:', error);
    res.status(500).json({
      status: 'unhealthy',
      timestamp: new Date().toISOString(),
      error: error.message
    });
  }
});

// Detailed health check with dependencies
router.get('/detailed', async (req, res) => {
  const health = {
    status: 'healthy',
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
    version: process.env.npm_package_version || '1.0.0',
    environment: process.env.NODE_ENV || 'development',
    dependencies: {
      database: { status: 'unknown' },
      redis: { status: 'unknown' }
    },
    memory: process.memoryUsage(),
    cpu: process.cpuUsage()
  };

  // Check database connection
  try {
    const dbResult = await query('SELECT 1 as test');
    health.dependencies.database = {
      status: 'healthy',
      responseTime: Date.now()
    };
  } catch (error) {
    health.dependencies.database = {
      status: 'unhealthy',
      error: error.message
    };
    health.status = 'degraded';
  }

  // Check Redis connection
  try {
    const redisClient = getRedisClient();
    const redisStart = Date.now();
    await redisClient.ping();
    health.dependencies.redis = {
      status: 'healthy',
      responseTime: Date.now() - redisStart
    };
  } catch (error) {
    health.dependencies.redis = {
      status: 'unhealthy',
      error: error.message
    };
    health.status = 'degraded';
  }

  // Set overall status
  if (health.dependencies.database.status === 'unhealthy' || 
      health.dependencies.redis.status === 'unhealthy') {
    health.status = 'unhealthy';
  }

  const statusCode = health.status === 'healthy' ? 200 : 
                    health.status === 'degraded' ? 200 : 503;

  res.status(statusCode).json(health);
});

// Basic metrics endpoint
router.get('/metrics', async (req, res) => {
  try {
    const metrics = {
      timestamp: new Date().toISOString(),
      uptime: process.uptime(),
      memory: process.memoryUsage(),
      cpu: process.cpuUsage(),
      system: {
        platform: process.platform,
        arch: process.arch,
        nodeVersion: process.version
      }
    };

    // Get booking statistics
    try {
      const bookingStats = await query(`
        SELECT 
          COUNT(*) as total_bookings,
          COUNT(CASE WHEN status = 'confirmed' THEN 1 END) as confirmed_bookings,
          COUNT(CASE WHEN status = 'cancelled' THEN 1 END) as cancelled_bookings,
          COUNT(CASE WHEN status = 'completed' THEN 1 END) as completed_bookings,
          COUNT(CASE WHEN start_time > NOW() THEN 1 END) as upcoming_bookings,
          COUNT(CASE WHEN start_time <= NOW() THEN 1 END) as past_bookings
        FROM bookings
      `);

      metrics.bookings = bookingStats.rows[0];

      // Convert string numbers to integers
      Object.keys(metrics.bookings).forEach(key => {
        metrics.bookings[key] = parseInt(metrics.bookings[key]);
      });
    } catch (error) {
      logger.error('Failed to fetch booking metrics:', error);
      metrics.bookings = { error: 'Failed to fetch booking statistics' };
    }

    // Get user statistics
    try {
      const userStats = await query(`
        SELECT 
          COUNT(*) as total_users,
          COUNT(CASE WHEN role = 'provider' THEN 1 END) as providers,
          COUNT(CASE WHEN role = 'admin' THEN 1 END) as admins
        FROM users
      `);

      metrics.users = userStats.rows[0];

      // Convert string numbers to integers
      Object.keys(metrics.users).forEach(key => {
        metrics.users[key] = parseInt(metrics.users[key]);
      });
    } catch (error) {
      logger.error('Failed to fetch user metrics:', error);
      metrics.users = { error: 'Failed to fetch user statistics' };
    }

    res.json(metrics);
  } catch (error) {
    logger.error('Metrics error:', error);
    res.status(500).json({
      error: 'Failed to fetch metrics',
      timestamp: new Date().toISOString()
    });
  }
});

// Readiness probe (for Kubernetes)
router.get('/ready', async (req, res) => {
  try {
    // Check if all critical dependencies are available
    await query('SELECT 1');
    const redisClient = getRedisClient();
    await redisClient.ping();
    
    res.json({ status: 'ready', timestamp: new Date().toISOString() });
  } catch (error) {
    logger.error('Readiness check failed:', error);
    res.status(503).json({
      status: 'not ready',
      timestamp: new Date().toISOString(),
      error: error.message
    });
  }
});

// Liveness probe (for Kubernetes)
router.get('/live', (req, res) => {
  res.json({ 
    status: 'alive', 
    timestamp: new Date().toISOString(),
    uptime: process.uptime()
  });
});

module.exports = router;