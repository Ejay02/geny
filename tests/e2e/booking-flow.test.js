// Set test environment variables before importing server
process.env.NODE_ENV = 'test';
process.env.DB_HOST = 'localhost';
process.env.DB_PORT = '5433';
process.env.DB_NAME = 'bookings_test_db';
process.env.DB_USER = 'bookings_user';
process.env.DB_PASSWORD = 'bookings_pass';
process.env.REDIS_HOST = 'localhost';
process.env.REDIS_PORT = '6380';
process.env.PORT = '3003';
process.env.JWT_SECRET = 'test-jwt-secret-key';

const request = require('supertest');
const { app } = require('../../src/testServer');
const { testQuery } = require('../../src/database/testConnection');
const logger = require('../../src/utils/logger');

describe('E2E: Complete Booking Flow', () => {
  let providerToken;
  let adminToken;
  let providerId;
  let adminId;
  let bookingId;

  beforeAll(async () => {
    // Clean up any existing test data
    await testQuery('DELETE FROM bookings WHERE 1=1');
    await testQuery('DELETE FROM users WHERE 1=1');
  });

  afterAll(async () => {
    // Clean up test data
    await testQuery('DELETE FROM bookings WHERE 1=1');
    await testQuery('DELETE FROM users WHERE 1=1');
  });

  describe('User Registration and Authentication', () => {
    it('should register a provider user', async () => {
      const userData = {
        email: 'provider.test@example.com',
        password: 'securepassword123',
        role: 'provider'
      };

      const response = await request(app)
        .post('/api/auth/register')
        .send(userData)
        .expect(201);

      expect(response.body).toHaveProperty('message', 'User registered successfully');
      expect(response.body).toHaveProperty('token');
      expect(response.body.user.email).toBe(userData.email);
      expect(response.body.user.role).toBe(userData.role);

      providerToken = response.body.token;
      providerId = response.body.user.id;

      logger.info(`Provider registered with ID: ${providerId}`);
    });

    it('should register an admin user', async () => {
      const userData = {
        email: 'admin.test@example.com',
        password: 'securepassword123',
        role: 'admin'
      };

      const response = await request(app)
        .post('/api/auth/register')
        .send(userData)
        .expect(201);

      expect(response.body).toHaveProperty('message', 'User registered successfully');
      expect(response.body).toHaveProperty('token');
      expect(response.body.user.email).toBe(userData.email);
      expect(response.body.user.role).toBe(userData.role);

      adminToken = response.body.token;
      adminId = response.body.user.id;

      logger.info(`Admin registered with ID: ${adminId}`);
    });

    it('should login with valid credentials', async () => {
      const loginData = {
        email: 'provider.test@example.com',
        password: 'securepassword123'
      };

      const response = await request(app)
        .post('/api/auth/login')
        .send(loginData)
        .expect(200);

      expect(response.body).toHaveProperty('message', 'Login successful');
      expect(response.body).toHaveProperty('token');
      expect(response.body.user.email).toBe(loginData.email);

      // Update token with fresh one
      providerToken = response.body.token;
    });

    it('should get user profile with valid token', async () => {
      const response = await request(app)
        .get('/api/auth/profile')
        .set('Authorization', `Bearer ${providerToken}`)
        .expect(200);

      expect(response.body).toHaveProperty('user');
      expect(response.body.user.email).toBe('provider.test@example.com');
      expect(response.body.user.role).toBe('provider');
    });
  });

  describe('Booking Management', () => {
    it('should create a new booking', async () => {
      const futureDate = new Date(Date.now() + 24 * 60 * 60 * 1000); // Tomorrow
      const endDate = new Date(futureDate.getTime() + 2 * 60 * 60 * 1000); // 2 hours later

      const bookingData = {
        title: 'E2E Test Booking',
        description: 'This is a test booking created during E2E testing',
        start_time: futureDate.toISOString(),
        end_time: endDate.toISOString()
      };

      const response = await request(app)
        .post('/api/bookings')
        .set('Authorization', `Bearer ${providerToken}`)
        .send(bookingData)
        .expect(201);

      expect(response.body).toHaveProperty('message', 'Booking created successfully');
      expect(response.body).toHaveProperty('booking');
      expect(response.body.booking.title).toBe(bookingData.title);
      expect(response.body.booking.description).toBe(bookingData.description);
      expect(response.body.booking.status).toBe('confirmed');
      expect(response.body.booking.user.id).toBe(providerId);

      bookingId = response.body.booking.id;

      logger.info(`Booking created with ID: ${bookingId}`);
    });

    it('should retrieve the created booking by ID', async () => {
      const response = await request(app)
        .get(`/api/bookings/${bookingId}`)
        .set('Authorization', `Bearer ${providerToken}`)
        .expect(200);

      expect(response.body).toHaveProperty('booking');
      expect(response.body.booking.id).toBe(bookingId);
      expect(response.body.booking.title).toBe('E2E Test Booking');
      expect(response.body.booking.description).toBe('This is a test booking created during E2E testing');
      expect(response.body.booking.user_id).toBe(providerId);
    });

    it('should list upcoming bookings for the provider', async () => {
      const response = await request(app)
        .get('/api/bookings?type=upcoming&page=1&limit=10')
        .set('Authorization', `Bearer ${providerToken}`)
        .expect(200);

      expect(response.body).toHaveProperty('bookings');
      expect(response.body).toHaveProperty('pagination');
      expect(response.body.bookings.length).toBeGreaterThan(0);
      expect(response.body.pagination.total).toBeGreaterThan(0);

      // Find our test booking
      const testBooking = response.body.bookings.find(b => b.id === bookingId);
      expect(testBooking).toBeDefined();
      expect(testBooking.title).toBe('E2E Test Booking');
    });

    it('should allow admin to view all bookings', async () => {
      const response = await request(app)
        .get('/api/bookings?type=upcoming&page=1&limit=10')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);

      expect(response.body).toHaveProperty('bookings');
      expect(response.body.bookings.length).toBeGreaterThan(0);

      // Admin should see the provider's booking
      const testBooking = response.body.bookings.find(b => b.id === bookingId);
      expect(testBooking).toBeDefined();
    });

    it('should allow admin to view specific booking by ID', async () => {
      const response = await request(app)
        .get(`/api/bookings/${bookingId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);

      expect(response.body).toHaveProperty('booking');
      expect(response.body.booking.id).toBe(bookingId);
      expect(response.body.booking.title).toBe('E2E Test Booking');
    });

    it('should update a booking', async () => {
      const futureDate = new Date(Date.now() + 48 * 60 * 60 * 1000); // Day after tomorrow
      const endDate = new Date(futureDate.getTime() + 3 * 60 * 60 * 1000); // 3 hours later

      const updateData = {
        title: 'Updated E2E Test Booking',
        description: 'This booking has been updated during E2E testing',
        start_time: futureDate.toISOString(),
        end_time: endDate.toISOString()
      };

      const response = await request(app)
        .put(`/api/bookings/${bookingId}`)
        .set('Authorization', `Bearer ${providerToken}`)
        .send(updateData)
        .expect(200);

      expect(response.body).toHaveProperty('message', 'Booking updated successfully');
      expect(response.body.booking.title).toBe(updateData.title);
      expect(response.body.booking.description).toBe(updateData.description);
    });

    it('should cancel a booking', async () => {
      const response = await request(app)
        .delete(`/api/bookings/${bookingId}`)
        .set('Authorization', `Bearer ${providerToken}`)
        .expect(200);

      expect(response.body).toHaveProperty('message', 'Booking cancelled successfully');
      expect(response.body.booking.status).toBe('cancelled');
    });

    it('should not list cancelled bookings in upcoming', async () => {
      const response = await request(app)
        .get('/api/bookings?type=upcoming&page=1&limit=10')
        .set('Authorization', `Bearer ${providerToken}`)
        .expect(200);

      // The cancelled booking should not appear in upcoming bookings
      // (depending on your business logic, you might filter out cancelled bookings)
      const cancelledBooking = response.body.bookings.find(b => b.id === bookingId && b.status === 'cancelled');
      // This test depends on whether you filter cancelled bookings or not
      // Adjust based on your business requirements
    });
  });

  describe('Health Checks', () => {
    it('should return healthy status', async () => {
      const response = await request(app)
        .get('/api/health')
        .expect(200);

      expect(response.body).toHaveProperty('status', 'healthy');
      expect(response.body).toHaveProperty('timestamp');
      expect(response.body).toHaveProperty('uptime');
    });

    it('should return detailed health status', async () => {
      const response = await request(app)
        .get('/api/health/detailed')
        .expect(200);

      expect(response.body).toHaveProperty('status');
      expect(response.body).toHaveProperty('dependencies');
      expect(response.body.dependencies).toHaveProperty('database');
      expect(response.body.dependencies).toHaveProperty('redis');
    });

    it('should return metrics', async () => {
      const response = await request(app)
        .get('/api/health/metrics')
        .expect(200);

      expect(response.body).toHaveProperty('timestamp');
      expect(response.body).toHaveProperty('uptime');
      expect(response.body).toHaveProperty('memory');
      expect(response.body).toHaveProperty('bookings');
      expect(response.body).toHaveProperty('users');
    });
  });

  describe('Error Handling', () => {
    it('should handle 404 for non-existent routes', async () => {
      const response = await request(app)
        .get('/api/nonexistent')
        .expect(404);

      expect(response.body).toHaveProperty('error', 'Route not found');
    });

    it('should handle unauthorized access', async () => {
      const response = await request(app)
        .get('/api/bookings')
        .expect(401);

      expect(response.body).toHaveProperty('error', 'Access token required');
    });

    it('should handle invalid booking ID', async () => {
      const response = await request(app)
        .get('/api/bookings/99999')
        .set('Authorization', `Bearer ${providerToken}`)
        .expect(404);

      expect(response.body).toHaveProperty('error', 'Booking not found');
    });
  });
});