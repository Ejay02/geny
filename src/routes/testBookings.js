const express = require('express');
const Joi = require('joi');
const { testQuery } = require('../database/testConnection');
const { authenticateToken, requireRole, canAccessBooking } = require('../middleware/testAuth');
const { publishBookingEvent, setCache, getCache, deleteCache } = require('../redis/connection');
const logger = require('../utils/logger');

const router = express.Router();

// Validation schemas
const createBookingSchema = Joi.object({
  title: Joi.string().min(1).max(255).required(),
  description: Joi.string().max(1000).optional(),
  start_time: Joi.date().iso().required(),
  end_time: Joi.date().iso().greater(Joi.ref('start_time')).required()
});

const listBookingsSchema = Joi.object({
  page: Joi.number().integer().min(1).default(1),
  limit: Joi.number().integer().min(1).max(100).default(10),
  type: Joi.string().valid('upcoming', 'past').default('upcoming'),
  user_id: Joi.number().integer().optional()
});

// Apply authentication to all routes
router.use(authenticateToken);

// Create booking
router.post('/', requireRole(['provider', 'admin']), async (req, res) => {
  try {
    const { error, value } = createBookingSchema.validate(req.body);
    if (error) {
      return res.status(400).json({ error: error.details[0].message });
    }

    const { title, description, start_time, end_time } = value;
    const userId = req.user.id;

    // Check if start_time is in the future
    if (new Date(start_time) <= new Date()) {
      return res.status(400).json({ error: 'Start time must be in the future' });
    }

    // Create booking
    const result = await testQuery(
      `INSERT INTO bookings (user_id, title, description, start_time, end_time) 
       VALUES ($1, $2, $3, $4, $5) 
       RETURNING id, user_id, title, description, start_time, end_time, status, created_at`,
      [userId, title, description, start_time, end_time]
    );

    const booking = result.rows[0];

    // Create booking data with user info
    const bookingData = {
      ...booking,
      user: {
        id: req.user.id,
        email: req.user.email,
        role: req.user.role
      }
    };

    // Cache the booking
    try {
      await setCache(`booking:${booking.id}`, JSON.stringify(booking), 300);
    } catch (cacheError) {
      logger.warn('Failed to cache booking:', cacheError);
    }

    // Publish booking event
    try {
      await publishBookingEvent('booking.created', bookingData);
    } catch (eventError) {
      logger.warn('Failed to publish booking event:', eventError);
    }

    // Broadcast to WebSocket clients
    const io = req.app.get('io');
    if (io) {
      io.emit('booking:created', bookingData);
    }

    logger.info(`Booking created: ${booking.id} by user ${userId}`);
    res.status(201).json({
      message: 'Booking created successfully',
      booking: bookingData
    });
  } catch (error) {
    logger.error('Create booking error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Get booking by ID
router.get('/:id', canAccessBooking, async (req, res) => {
  try {
    const bookingId = parseInt(req.params.id);
    
    // Try cache first
    try {
      const cached = await getCache(`booking:${bookingId}`);
      if (cached) {
        return res.json({ booking: JSON.parse(cached) });
      }
    } catch (cacheError) {
      logger.warn('Cache read error:', cacheError);
    }

    const result = await testQuery(
      'SELECT * FROM bookings WHERE id = $1',
      [bookingId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Booking not found' });
    }

    const booking = result.rows[0];

    // Cache the result
    try {
      await setCache(`booking:${bookingId}`, JSON.stringify(booking), 300);
    } catch (cacheError) {
      logger.warn('Failed to cache booking:', cacheError);
    }

    res.json({ booking });
  } catch (error) {
    logger.error('Get booking error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// List bookings with pagination and filtering
router.get('/', async (req, res) => {
  try {
    const { error, value } = listBookingsSchema.validate(req.query);
    if (error) {
      return res.status(400).json({ error: error.details[0].message });
    }

    const { page, limit, type, user_id } = value;
    const offset = (page - 1) * limit;
    const userId = req.user.id;
    const userRole = req.user.role;

    // Build query based on filters and permissions
    let whereClause = '';
    let params = [];
    let paramIndex = 1;

    // Role-based filtering
    if (userRole === 'provider') {
      whereClause = 'WHERE user_id = $1';
      params.push(userId);
      paramIndex++;
    } else if (userRole === 'admin' && user_id) {
      whereClause = 'WHERE user_id = $1';
      params.push(user_id);
      paramIndex++;
    }

    // Time-based filtering
    const now = new Date().toISOString();
    if (type === 'upcoming') {
      const timeFilter = `start_time > $${paramIndex}`;
      whereClause = whereClause ? `${whereClause} AND ${timeFilter}` : `WHERE ${timeFilter}`;
      params.push(now);
      paramIndex++;
    } else if (type === 'past') {
      const timeFilter = `end_time < $${paramIndex}`;
      whereClause = whereClause ? `${whereClause} AND ${timeFilter}` : `WHERE ${timeFilter}`;
      params.push(now);
      paramIndex++;
    }

    // Try cache first for common queries
    const cacheKey = `bookings:${userId}:${type}:${page}:${limit}:${user_id || 'all'}`;
    try {
      const cached = await getCache(cacheKey);
      if (cached) {
        return res.json(JSON.parse(cached));
      }
    } catch (cacheError) {
      logger.warn('Cache read error:', cacheError);
    }

    // Get total count
    const countQuery = `SELECT COUNT(*) as total FROM bookings ${whereClause}`;
    const countResult = await testQuery(countQuery, params);
    const total = parseInt(countResult.rows[0].total);

    // Get bookings
    const bookingsQuery = `
      SELECT id, user_id, title, description, start_time, end_time, status, created_at, updated_at
      FROM bookings 
      ${whereClause}
      ORDER BY start_time ASC
      LIMIT $${paramIndex} OFFSET $${paramIndex + 1}
    `;
    
    params.push(limit, offset);
    const bookingsResult = await testQuery(bookingsQuery, params);

    const response = {
      bookings: bookingsResult.rows,
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit)
      },
      filters: {
        type,
        user_id: userRole === 'admin' ? user_id : userId
      }
    };

    // Cache the result
    try {
      await setCache(cacheKey, JSON.stringify(response), 60); // Shorter TTL for lists
    } catch (cacheError) {
      logger.warn('Failed to cache bookings list:', cacheError);
    }

    res.json(response);
  } catch (error) {
    logger.error('List bookings error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Update booking
router.put('/:id', canAccessBooking, async (req, res) => {
  try {
    const bookingId = parseInt(req.params.id);
    const { title, description, start_time, end_time, status } = req.body;

    // Validate input
    const updateSchema = Joi.object({
      title: Joi.string().min(1).max(255).optional(),
      description: Joi.string().max(1000).optional(),
      start_time: Joi.date().iso().optional(),
      end_time: Joi.date().iso().optional(),
      status: Joi.string().valid('confirmed', 'cancelled', 'completed').optional()
    });

    const { error, value } = updateSchema.validate(req.body);
    if (error) {
      return res.status(400).json({ error: error.details[0].message });
    }

    // Build update query dynamically
    const updates = [];
    const params = [];
    let paramIndex = 1;

    Object.entries(value).forEach(([key, val]) => {
      if (val !== undefined) {
        updates.push(`${key} = $${paramIndex}`);
        params.push(val);
        paramIndex++;
      }
    });

    if (updates.length === 0) {
      return res.status(400).json({ error: 'No valid fields to update' });
    }

    updates.push(`updated_at = CURRENT_TIMESTAMP`);
    params.push(bookingId);

    const updateQuery = `
      UPDATE bookings 
      SET ${updates.join(', ')}
      WHERE id = $${paramIndex}
      RETURNING *
    `;

    const result = await testQuery(updateQuery, params);
    const booking = result.rows[0];

    // Clear cache
    try {
      await deleteCache(`booking:${bookingId}`);
    } catch (cacheError) {
      logger.warn('Failed to clear booking cache:', cacheError);
    }

    logger.info(`Booking updated: ${bookingId}`);
    res.json({ booking, message: 'Booking updated successfully' });
  } catch (error) {
    logger.error('Update booking error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Cancel booking (soft delete)
router.delete('/:id', canAccessBooking, async (req, res) => {
  try {
    const bookingId = parseInt(req.params.id);

    const result = await testQuery(
      `UPDATE bookings 
       SET status = 'cancelled', updated_at = CURRENT_TIMESTAMP
       WHERE id = $1 AND status != 'cancelled'
       RETURNING *`,
      [bookingId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Booking not found or already cancelled' });
    }

    const booking = result.rows[0];

    // Clear cache
    try {
      await deleteCache(`booking:${bookingId}`);
    } catch (cacheError) {
      logger.warn('Failed to clear booking cache:', cacheError);
    }

    // Publish cancellation event
    try {
      await publishBookingEvent('booking.cancelled', {
        bookingId: booking.id,
        userId: booking.user_id,
        title: booking.title
      });
    } catch (eventError) {
      logger.warn('Failed to publish cancellation event:', eventError);
    }

    // Broadcast to WebSocket clients
    const io = req.app.get('io');
    if (io) {
      io.emit('booking:cancelled', {
        id: booking.id,
        title: booking.title,
        user_id: booking.user_id
      });
    }

    logger.info(`Booking cancelled: ${bookingId}`);
    res.json({ booking, message: 'Booking cancelled successfully' });
  } catch (error) {
    logger.error('Cancel booking error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

module.exports = router;