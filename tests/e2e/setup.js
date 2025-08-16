// Set test environment variables FIRST
process.env.NODE_ENV = 'test';
process.env.DB_HOST = 'localhost';
process.env.DB_PORT = '5433';
process.env.DB_NAME = 'bookings_test_db';
process.env.DB_USER = 'bookings_user';
process.env.DB_PASSWORD = 'bookings_pass';
process.env.REDIS_HOST = 'localhost';
process.env.REDIS_PORT = '6380';
process.env.PORT = '3003';
process.env.JWT_SECRET = 'test-jwt-secret-key-for-e2e-tests';
process.env.JWT_EXPIRES_IN = '1h';

const { connectTestDB, testQuery, closeTestDB } = require('../../src/database/testConnection');
const { connectRedis, disconnectRedis } = require('../../src/redis/connection');
const logger = require('../../src/utils/logger');
const fs = require('fs');
const path = require('path');

// Global setup
beforeAll(async () => {
  try {
    // Connect to test database and Redis
     await connectTestDB();
     await connectRedis();
    
    // Run migrations using the migrate.js module
    const { runMigrations } = require('../../src/database/migrate');
    // Override the query function in migrate.js to use testQuery
    const originalQuery = require('../../src/database/connection').query;
    require('../../src/database/connection').query = testQuery;
    
    await runMigrations();
    
    // Restore original query function
    require('../../src/database/connection').query = originalQuery;
    
    logger.info('E2E test environment setup completed');
  } catch (error) {
    logger.error('E2E test setup failed:', error);
    throw error;
  }
}, 30000);

// Global teardown
afterAll(async () => {
  try {
    // Clean up test data
    await testQuery('DELETE FROM bookings WHERE 1=1');
    await testQuery('DELETE FROM users WHERE 1=1');
    
    // Close all connections
    await closeTestDB();
    await disconnectRedis();
    
    logger.info('E2E test cleanup completed');
  } catch (error) {
    logger.error('E2E test cleanup failed:', error);
  }
});