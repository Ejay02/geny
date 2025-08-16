const request = require('supertest');
const jwt = require('jsonwebtoken');

// Set test port to avoid conflicts
process.env.PORT = 3002;
process.env.NODE_ENV = 'test';

const { app } = require('../../src/server');
const { query } = require('../../src/database/connection');
const { publishBookingEvent, setCache, getCache, deleteCache } = require('../../src/redis/connection');

// Mock dependencies
jest.mock('../../src/database/connection');
jest.mock('../../src/redis/connection');
jest.mock('../../src/utils/logger');

describe('Bookings API', () => {
  let providerToken;
  let adminToken;
  const mockUser = {
    id: 1,
    email: 'provider@example.com',
    role: 'provider'
  };
  const mockAdmin = {
    id: 2,
    email: 'admin@example.com',
    role: 'admin'
  };

  beforeEach(() => {
    jest.clearAllMocks();
    
    // Create test tokens
    providerToken = jwt.sign(
      { userId: mockUser.id, email: mockUser.email, role: mockUser.role },
      process.env.JWT_SECRET || 'test-secret'
    );
    
    adminToken = jwt.sign(
      { userId: mockAdmin.id, email: mockAdmin.email, role: mockAdmin.role },
      process.env.JWT_SECRET || 'test-secret'
    );

    // Mock Redis functions
    publishBookingEvent.mockResolvedValue();
    setCache.mockResolvedValue();
    getCache.mockResolvedValue(null);
    deleteCache.mockResolvedValue();
  });

  describe('POST /api/bookings', () => {
    it('should create a booking successfully', async () => {
      const futureDate = new Date(Date.now() + 24 * 60 * 60 * 1000); // Tomorrow
      const endDate = new Date(futureDate.getTime() + 60 * 60 * 1000); // 1 hour later
      
      const bookingData = {
        title: 'Test Booking',
        description: 'Test Description',
        start_time: futureDate.toISOString(),
        end_time: endDate.toISOString()
      };

      // Mock database responses
      query
        .mockResolvedValueOnce({ rows: [mockUser] }) // Auth check
        .mockResolvedValueOnce({ // Create booking
          rows: [{
            id: 1,
            user_id: mockUser.id,
            title: bookingData.title,
            description: bookingData.description,
            start_time: bookingData.start_time,
            end_time: bookingData.end_time,
            status: 'confirmed',
            created_at: new Date()
          }]
        });

      const response = await request(app)
        .post('/api/bookings')
        .set('Authorization', `Bearer ${providerToken}`)
        .send(bookingData)
        .expect(201);

      expect(response.body).toHaveProperty('message', 'Booking created successfully');
      expect(response.body).toHaveProperty('booking');
      expect(response.body.booking.title).toBe(bookingData.title);
      expect(publishBookingEvent).toHaveBeenCalledWith('booking.created', expect.any(Object));
    });

    it('should reject booking with past start time', async () => {
      const pastDate = new Date(Date.now() - 24 * 60 * 60 * 1000); // Yesterday
      const endDate = new Date(pastDate.getTime() + 60 * 60 * 1000);
      
      const bookingData = {
        title: 'Test Booking',
        description: 'Test Description',
        start_time: pastDate.toISOString(),
        end_time: endDate.toISOString()
      };

      query.mockResolvedValueOnce({ rows: [mockUser] }); // Auth check

      const response = await request(app)
        .post('/api/bookings')
        .set('Authorization', `Bearer ${providerToken}`)
        .send(bookingData)
        .expect(400);

      expect(response.body).toHaveProperty('error', 'Start time must be in the future');
    });

    it('should validate required fields', async () => {
      query.mockResolvedValueOnce({ rows: [mockUser] }); // Auth check

      const response = await request(app)
        .post('/api/bookings')
        .set('Authorization', `Bearer ${providerToken}`)
        .send({
          title: '', // Empty title
          start_time: 'invalid-date',
          end_time: 'invalid-date'
        })
        .expect(400);

      expect(response.body).toHaveProperty('error');
    });

    it('should require authentication', async () => {
      const response = await request(app)
        .post('/api/bookings')
        .send({
          title: 'Test Booking',
          start_time: new Date().toISOString(),
          end_time: new Date().toISOString()
        })
        .expect(401);

      expect(response.body).toHaveProperty('error', 'Access token required');
    });
  });

  describe('GET /api/bookings/:id', () => {
    it('should get booking by id for owner', async () => {
      const mockBooking = {
        id: 1,
        user_id: mockUser.id,
        title: 'Test Booking',
        description: 'Test Description',
        start_time: new Date(),
        end_time: new Date(),
        status: 'confirmed',
        user_email: mockUser.email,
        user_role: mockUser.role
      };

      query
        .mockResolvedValueOnce({ rows: [mockUser] }) // Auth check
        .mockResolvedValueOnce({ rows: [{ user_id: mockUser.id }] }) // Access check
        .mockResolvedValueOnce({ rows: [mockBooking] }); // Get booking

      const response = await request(app)
        .get('/api/bookings/1')
        .set('Authorization', `Bearer ${providerToken}`)
        .expect(200);

      expect(response.body).toHaveProperty('booking');
      expect(response.body.booking.id).toBe(mockBooking.id);
      expect(response.body.booking.title).toBe(mockBooking.title);
    });

    it('should deny access to other users booking', async () => {
      query
        .mockResolvedValueOnce({ rows: [mockUser] }) // Auth check
        .mockResolvedValueOnce({ rows: [{ user_id: 999 }] }); // Different user's booking

      const response = await request(app)
        .get('/api/bookings/1')
        .set('Authorization', `Bearer ${providerToken}`)
        .expect(403);

      expect(response.body).toHaveProperty('error', 'Access denied to this booking');
    });

    it('should allow admin to access any booking', async () => {
      const mockBooking = {
        id: 1,
        user_id: 999, // Different user
        title: 'Test Booking',
        description: 'Test Description',
        start_time: new Date(),
        end_time: new Date(),
        status: 'confirmed',
        user_email: 'other@example.com',
        user_role: 'provider'
      };

      query
        .mockResolvedValueOnce({ rows: [mockAdmin] }) // Auth check (admin)
        .mockResolvedValueOnce({ rows: [mockBooking] }); // Get booking

      const response = await request(app)
        .get('/api/bookings/1')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);

      expect(response.body).toHaveProperty('booking');
      expect(response.body.booking.id).toBe(mockBooking.id);
    });
  });

  describe('GET /api/bookings', () => {
    it('should list upcoming bookings for provider', async () => {
      const mockBookings = [
        {
          id: 1,
          user_id: mockUser.id,
          title: 'Upcoming Booking 1',
          start_time: new Date(Date.now() + 24 * 60 * 60 * 1000),
          user_email: mockUser.email,
          user_role: mockUser.role
        },
        {
          id: 2,
          user_id: mockUser.id,
          title: 'Upcoming Booking 2',
          start_time: new Date(Date.now() + 48 * 60 * 60 * 1000),
          user_email: mockUser.email,
          user_role: mockUser.role
        }
      ];

      query
        .mockResolvedValueOnce({ rows: [mockUser] }) // Auth check
        .mockResolvedValueOnce({ rows: mockBookings }) // Get bookings
        .mockResolvedValueOnce({ rows: [{ total: '2' }] }); // Count

      const response = await request(app)
        .get('/api/bookings?type=upcoming&page=1&limit=10')
        .set('Authorization', `Bearer ${providerToken}`)
        .expect(200);

      expect(response.body).toHaveProperty('bookings');
      expect(response.body).toHaveProperty('pagination');
      expect(response.body.bookings).toHaveLength(2);
      expect(response.body.pagination.total).toBe(2);
    });

    it('should list past bookings', async () => {
      const mockBookings = [
        {
          id: 3,
          user_id: mockUser.id,
          title: 'Past Booking',
          start_time: new Date(Date.now() - 24 * 60 * 60 * 1000),
          user_email: mockUser.email,
          user_role: mockUser.role
        }
      ];

      query
        .mockResolvedValueOnce({ rows: [mockUser] }) // Auth check
        .mockResolvedValueOnce({ rows: mockBookings }) // Get bookings
        .mockResolvedValueOnce({ rows: [{ total: '1' }] }); // Count

      const response = await request(app)
        .get('/api/bookings?type=past&page=1&limit=10')
        .set('Authorization', `Bearer ${providerToken}`)
        .expect(200);

      expect(response.body).toHaveProperty('bookings');
      expect(response.body.bookings).toHaveLength(1);
      expect(response.body.bookings[0].title).toBe('Past Booking');
    });

    it('should validate pagination parameters', async () => {
      query.mockResolvedValueOnce({ rows: [mockUser] }); // Auth check

      const response = await request(app)
        .get('/api/bookings?page=0&limit=101') // Invalid page and limit
        .set('Authorization', `Bearer ${providerToken}`)
        .expect(400);

      expect(response.body).toHaveProperty('error');
    });
  });
});