const express = require('express');
const { testQuery } = require('../database/testConnection');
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

  // Check database connection using test database
  try {
    const dbResult = await testQuery('SELECT 1 as test');
    health.dependencies.database = {
      status: 'healthy',
      responseTime: Date.now(),
      connection: 'active'
    };
  } catch (error) {
    logger.error('Database health check failed:', error);
    health.dependencies.database = {
      status: 'unhealthy',
      error: error.message
    };
    health.status = 'degraded';
  }

  // Check Redis connection
  try {
    const redisClient = getRedisClient();
    if (redisClient && redisClient.isOpen) {
      await redisClient.ping();
      health.dependencies.redis = {
        status: 'healthy',
        connection: 'active'
      };
    } else {
      health.dependencies.redis = {
        status: 'unhealthy',
        error: 'Redis client not connected'
      };
      health.status = 'degraded';
    }
  } catch (error) {
    logger.error('Redis health check failed:', error);
    health.dependencies.redis = {
      status: 'unhealthy',
      error: error.message
    };
    health.status = 'degraded';
  }

  const statusCode = health.status === 'healthy' ? 200 : 503;
  res.status(statusCode).json(health);
});

// Application metrics
router.get('/metrics', async (req, res) => {
  try {
    const metrics = {
      timestamp: new Date().toISOString(),
      uptime: process.uptime(),
      memory: process.memoryUsage(),
      cpu: process.cpuUsage(),
      eventLoop: {
        delay: 0 // Simplified for test environment
      },
      gc: {
        runs: 0 // Simplified for test environment
      }
    };

    // Get simple table counts for test metrics
    try {
      const bookingsCount = await testQuery('SELECT COUNT(*) as count FROM bookings');
      const usersCount = await testQuery('SELECT COUNT(*) as count FROM users');
      
      metrics.bookings = parseInt(bookingsCount.rows[0].count);
      metrics.users = parseInt(usersCount.rows[0].count);
    } catch (error) {
      logger.error('Database metrics error:', error);
      metrics.bookings = 0;
      metrics.users = 0;
    }

    res.json(metrics);
  } catch (error) {
    logger.error('Metrics error:', error);
    res.status(500).json({
      error: 'Failed to retrieve metrics',
      timestamp: new Date().toISOString()
    });
  }
});

// Readiness probe
router.get('/ready', async (req, res) => {
  try {
    // Check if all dependencies are ready
    await testQuery('SELECT 1');
    const redisClient = getRedisClient();
    if (redisClient && redisClient.isOpen) {
      await redisClient.ping();
    }
    
    res.json({ status: 'ready', timestamp: new Date().toISOString() });
  } catch (error) {
    logger.error('Readiness check failed:', error);
    res.status(503).json({ 
      status: 'not ready', 
      error: error.message,
      timestamp: new Date().toISOString() 
    });
  }
});

// Liveness probe
router.get('/live', (req, res) => {
  res.json({ 
    status: 'alive', 
    timestamp: new Date().toISOString(),
    uptime: process.uptime()
  });
});

module.exports = router;