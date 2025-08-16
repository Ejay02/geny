const { Pool } = require('pg');
const logger = require('../utils/logger');

// Create a new pool with current environment variables
const createTestPool = () => {
  return new Pool({
    host: process.env.DB_HOST || 'localhost',
    port: process.env.DB_PORT || 5432,
    database: process.env.DB_NAME || 'bookings_db',
    user: process.env.DB_USER || 'postgres',
    password: process.env.DB_PASSWORD || 'password',
    max: 20,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 2000,
  });
};

let testPool;

const connectTestDB = async () => {
  try {
    testPool = createTestPool();
    const client = await testPool.connect();
    logger.info('Connected to test PostgreSQL database');
    client.release();
    return testPool;
  } catch (error) {
    logger.error('Test database connection failed:', error);
    throw error;
  }
};

const testQuery = async (text, params) => {
  const start = Date.now();
  try {
    if (!testPool) {
      testPool = createTestPool();
    }
    const res = await testPool.query(text, params);
    const duration = Date.now() - start;
    logger.debug('Executed test query', { text, duration, rows: res.rowCount });
    return res;
  } catch (error) {
    logger.error('Test query error:', { text, error: error.message });
    throw error;
  }
};

const getTestClient = async () => {
  if (!testPool) {
    testPool = createTestPool();
  }
  return await testPool.connect();
};

const closeTestDB = async () => {
  if (testPool) {
    await testPool.end();
    testPool = null;
    logger.info('Test database connection closed');
  }
};

module.exports = {
  connectTestDB,
  testQuery,
  getTestClient,
  getTestPool: () => testPool,
  closeTestDB
};