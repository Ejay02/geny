const express = require('express');
const Joi = require('joi');
const { query } = require('../database/connection');
const { authenticateToken, requireRole, canAccessBooking } = require('../middleware/auth');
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
    const result = await query(
      `INSERT INTO bookings (user_id, title, description, start_time, end_time) 
       VALUES ($1, $2, $3, $4, $5) 
       RETURNING id, user_id, title, description, start_time, end_time, status, created_at`,
      [userId, title, description, start_time, end_time]
    );

    const booking = result.rows[0];

    // Clear cache for user's bookings
    await deleteCache(`bookings:user:${userId}:*`);

    // Broadcast booking created event
    const io = req.app.get('io');
    const bookingData = {
      ...booking,
      user: {
        id: req.user.id,
        email: req.user.email,
        role: req.user.role
      }
    };

    // Publish to Redis for other services
    await publishBookingEvent('booking.created', bookingData);

    // Broadcast via WebSocket to all connected clients
    io.emit('booking:created', bookingData);

    logger.info(`Booking created: ${booking.id} by user ${userId}`);

    res.status(201).json({
      message: 'Booking created successfully',
      booking: bookingData
    });
  } catch (error) {
    logger.error('Create booking error:', error);
    res.status(500).json({ error: 'Failed to create booking' });
  }
});

// Get booking by ID
router.get('/:id', canAccessBooking, async (req, res) => {
  try {
    const bookingId = req.params.id;
    const cacheKey = `booking:${bookingId}`;

    // Try to get from cache first
    let booking = await getCache(cacheKey);

    if (!booking) {
      const result = await query(
        `SELECT b.*, u.email as user_email, u.role as user_role 
         FROM bookings b 
         JOIN users u ON b.user_id = u.id 
         WHERE b.id = $1`,
        [bookingId]
      );

      if (result.rows.length === 0) {
        return res.status(404).json({ error: 'Booking not found' });
      }

      booking = result.rows[0];
      
      // Cache for 1 hour
      await setCache(cacheKey, booking, 3600);
    }

    res.json({ booking });
  } catch (error) {
    logger.error('Get booking error:', error);
    res.status(500).json({ error: 'Failed to fetch booking' });
  }
});

// List bookings (upcoming/past) with pagination
router.get('/', async (req, res) => {
  try {
    const { error, value } = listBookingsSchema.validate(req.query);
    if (error) {
      return res.status(400).json({ error: error.details[0].message });
    }

    const { page, limit, type, user_id } = value;
    const offset = (page - 1) * limit;
    const currentTime = new Date().toISOString();

    // Build query based on user role and filters
    let whereClause = '';
    let queryParams = [limit, offset];
    let paramIndex = 3;

    // Role-based filtering
    if (req.user.role === 'provider') {
      whereClause = 'WHERE b.user_id = $3';
      queryParams.push(req.user.id);
      paramIndex++;
    } else if (req.user.role === 'admin' && user_id) {
      whereClause = 'WHERE b.user_id = $3';
      queryParams.push(user_id);
      paramIndex++;
    }

    // Time-based filtering
    const timeCondition = type === 'upcoming' 
      ? `b.start_time > $${paramIndex}` 
      : `b.start_time <= $${paramIndex}`;
    
    if (whereClause) {
      whereClause += ` AND ${timeCondition}`;
    } else {
      whereClause = `WHERE ${timeCondition}`;
    }
    
    queryParams.push(currentTime);

    // Order by start_time
    const orderBy = type === 'upcoming' ? 'ASC' : 'DESC';

    const cacheKey = `bookings:${req.user.role}:${req.user.id}:${type}:${page}:${limit}:${user_id || 'all'}`;
    
    // Try cache first
    let result = await getCache(cacheKey);

    if (!result) {
      // Get bookings
      const bookingsResult = await query(
        `SELECT b.*, u.email as user_email, u.role as user_role 
         FROM bookings b 
         JOIN users u ON b.user_id = u.id 
         ${whereClause} 
         ORDER BY b.start_time ${orderBy} 
         LIMIT $1 OFFSET $2`,
        queryParams
      );

      // Get total count for pagination
      const countParams = queryParams.slice(2); // Remove limit and offset
      const countResult = await query(
        `SELECT COUNT(*) as total 
         FROM bookings b 
         JOIN users u ON b.user_id = u.id 
         ${whereClause}`,
        countParams
      );

      const total = parseInt(countResult.rows[0].total);
      const totalPages = Math.ceil(total / limit);

      result = {
        bookings: bookingsResult.rows,
        pagination: {
          page,
          limit,
          total,
          totalPages,
          hasNext: page < totalPages,
          hasPrev: page > 1
        }
      };

      // Cache for 5 minutes
      await setCache(cacheKey, result, 300);
    }

    res.json(result);
  } catch (error) {
    logger.error('List bookings error:', error);
    res.status(500).json({ error: 'Failed to fetch bookings' });
  }
});

// Update booking (admin only or own booking)
router.put('/:id', canAccessBooking, async (req, res) => {
  try {
    const bookingId = req.params.id;
    const { error, value } = createBookingSchema.validate(req.body);
    if (error) {
      return res.status(400).json({ error: error.details[0].message });
    }

    const { title, description, start_time, end_time } = value;

    // Check if start_time is in the future
    if (new Date(start_time) <= new Date()) {
      return res.status(400).json({ error: 'Start time must be in the future' });
    }

    const result = await query(
      `UPDATE bookings 
       SET title = $1, description = $2, start_time = $3, end_time = $4, updated_at = CURRENT_TIMESTAMP 
       WHERE id = $5 
       RETURNING *`,
      [title, description, start_time, end_time, bookingId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Booking not found' });
    }

    const booking = result.rows[0];

    // Clear cache
    await deleteCache(`booking:${bookingId}`);
    await deleteCache(`bookings:user:${booking.user_id}:*`);

    // Broadcast update event
    const io = req.app.get('io');
    await publishBookingEvent('booking.updated', booking);
    io.emit('booking:updated', booking);

    logger.info(`Booking updated: ${bookingId}`);

    res.json({
      message: 'Booking updated successfully',
      booking
    });
  } catch (error) {
    logger.error('Update booking error:', error);
    res.status(500).json({ error: 'Failed to update booking' });
  }
});

// Cancel booking
router.delete('/:id', canAccessBooking, async (req, res) => {
  try {
    const bookingId = req.params.id;

    const result = await query(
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
    await deleteCache(`booking:${bookingId}`);
    await deleteCache(`bookings:user:${booking.user_id}:*`);

    // Broadcast cancellation event
    const io = req.app.get('io');
    await publishBookingEvent('booking.cancelled', booking);
    io.emit('booking:cancelled', booking);

    logger.info(`Booking cancelled: ${bookingId}`);

    res.json({
      message: 'Booking cancelled successfully',
      booking
    });
  } catch (error) {
    logger.error('Cancel booking error:', error);
    res.status(500).json({ error: 'Failed to cancel booking' });
  }
});

module.exports = router;