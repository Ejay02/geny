const redis = require('redis');
const logger = require('../utils/logger');

let client;
let publisher;
let subscriber;

const connectRedis = async () => {
  try {
    const redisConfig = {
      host: process.env.REDIS_HOST || 'localhost',
      port: process.env.REDIS_PORT || 6379,
      password: process.env.REDIS_PASSWORD || undefined,
      retryDelayOnFailover: 100,
      maxRetriesPerRequest: 3,
    };

    // Main client for general operations
    client = redis.createClient(redisConfig);
    
    // Publisher for broadcasting events
    publisher = redis.createClient(redisConfig);
    
    // Subscriber for listening to events
    subscriber = redis.createClient(redisConfig);

    client.on('error', (err) => {
      logger.error('Redis Client Error:', err);
    });

    publisher.on('error', (err) => {
      logger.error('Redis Publisher Error:', err);
    });

    subscriber.on('error', (err) => {
      logger.error('Redis Subscriber Error:', err);
    });

    await client.connect();
    await publisher.connect();
    await subscriber.connect();

    logger.info('Connected to Redis');
    
    return { client, publisher, subscriber };
  } catch (error) {
    logger.error('Redis connection failed:', error);
    throw error;
  }
};

const getRedisClient = () => {
  if (!client) {
    throw new Error('Redis client not initialized');
  }
  return client;
};

const getRedisPublisher = () => {
  if (!publisher) {
    throw new Error('Redis publisher not initialized');
  }
  return publisher;
};

const getRedisSubscriber = () => {
  if (!subscriber) {
    throw new Error('Redis subscriber not initialized');
  }
  return subscriber;
};

// Publish booking events
const publishBookingEvent = async (event, data) => {
  try {
    const message = JSON.stringify({ event, data, timestamp: new Date().toISOString() });
    await publisher.publish('booking_events', message);
    logger.info(`Published booking event: ${event}`, { bookingId: data.id });
  } catch (error) {
    logger.error('Failed to publish booking event:', error);
  }
};

// Cache operations
const setCache = async (key, value, ttl = 3600) => {
  try {
    await client.setEx(key, ttl, JSON.stringify(value));
  } catch (error) {
    logger.error('Cache set error:', error);
  }
};

const getCache = async (key) => {
  try {
    const value = await client.get(key);
    return value ? JSON.parse(value) : null;
  } catch (error) {
    logger.error('Cache get error:', error);
    return null;
  }
};

const deleteCache = async (key) => {
  try {
    await client.del(key);
  } catch (error) {
    logger.error('Cache delete error:', error);
  }
};

const disconnectRedis = async () => {
  try {
    if (client) {
      await client.disconnect();
      client = null;
    }
    if (publisher) {
      await publisher.disconnect();
      publisher = null;
    }
    if (subscriber) {
      await subscriber.disconnect();
      subscriber = null;
    }
    logger.info('Redis connections closed');
  } catch (error) {
    logger.error('Error closing Redis connections:', error);
  }
};

module.exports = {
  connectRedis,
  getRedisClient,
  getRedisPublisher,
  getRedisSubscriber,
  publishBookingEvent,
  setCache,
  getCache,
  deleteCache,
  disconnectRedis
};