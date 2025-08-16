# Bookings Microservice

A minimal yet comprehensive bookings microservice built with Node.js, Express, PostgreSQL, Redis, and WebSockets. This service provides JWT-based authentication, real-time booking notifications, background job processing, and comprehensive monitoring.

## Features

- **REST API Endpoints**: Create, retrieve, and list bookings with pagination
- **Authentication & Authorization**: JWT-based auth with role-based access (provider/admin)
- **Real-time Updates**: WebSocket broadcasting for booking events
- **Background Jobs**: Automated reminder system (10 minutes before booking start)
- **Caching**: Redis integration for improved performance
- **Database**: PostgreSQL with migrations
- **Monitoring**: Health checks and basic metrics
- **Testing**: Unit tests and E2E happy path tests
- **Containerization**: Docker and docker-compose setup

## API Endpoints

### Authentication

- `POST /api/auth/register` - Register new user
- `POST /api/auth/login` - User login
- `GET /api/auth/profile` - Get user profile

### Bookings

- `POST /api/bookings` - Create booking (provider/admin)
- `GET /api/bookings/:id` - Get booking by ID
- `GET /api/bookings` - List bookings (paginated, upcoming/past)
- `PUT /api/bookings/:id` - Update booking
- `DELETE /api/bookings/:id` - Cancel booking

### Health & Monitoring

- `GET /api/health` - Basic health check
- `GET /api/health/detailed` - Detailed health with dependencies
- `GET /api/health/metrics` - Application metrics
- `GET /api/health/ready` - Readiness probe
- `GET /api/health/live` - Liveness probe

## Assumptions & Decisions

### Architecture Decisions

1. **Node.js/Express**: Chosen for rapid development and excellent ecosystem support. Less boilerplate code and configuration. Smaller bundle size and faster startup times. NestJS would be excellent for larger, more complex applications
2. **PostgreSQL**: Selected for ACID compliance and complex query support needed for booking management
3. **Redis**: Used for caching and pub/sub messaging for real-time features
4. **JWT Authentication**: Stateless authentication suitable for microservices
5. **Role-based Access**: Two roles (provider, admin) with different permissions

### Business Logic Assumptions

1. **Booking Ownership**: Providers can only access their own bookings, admins can access all
2. **Booking States**: Three states - confirmed, cancelled, completed
3. **Time Validation**: Bookings can only be created for future dates
4. **Reminder Timing**: Single reminder sent 10 minutes before booking start
5. **Pagination**: Default 10 items per page, maximum 100

### Technical Decisions

1. **Database Schema**: Simple normalized structure with foreign key constraints
2. **Caching Strategy**: Cache individual bookings and paginated lists with TTL
3. **Error Handling**: Centralized error handling with structured logging
4. **Security**: Helmet.js for security headers, bcrypt for password hashing
5. **Background Jobs**: Cron-based job scheduler for simplicity

### Data Model

- **Users**: id, email, password_hash, role, timestamps
- **Bookings**: id, user_id, title, description, start_time, end_time, status, reminder_sent, timestamps

## Setup Instructions

### Prerequisites

- Node.js 18+
- PostgreSQL 12+
- Redis 6+
- Docker & Docker Compose (for containerized setup)

### Local Development Setup

1. **Clone the repository**

   ```bash
   git clone <repository-url>
   cd bookings-microservice
   ```

2. **Install dependencies**

   ```bash
   npm install
   ```

3. **Environment Configuration**

   ```bash
   cp .env.example .env
   # Edit .env with your database and Redis credentials
   ```

4. **Database Setup**

   ```bash
   # Create PostgreSQL database
   createdb bookings_db

   # Run migrations
   npm run migrate
   ```

5. **Start Redis**

   ```bash
   redis-server
   ```

6. **Start the application**

   ```bash
   # Development mode with auto-reload
   npm run dev

   # Production mode
   npm start
   ```

### Docker Setup (Recommended)

1. **Start all services**

   ```bash
   docker-compose up -d
   ```

2. **Check service health**

   ```bash
   docker-compose ps
   curl http://localhost:3001/api/health
   ```

3. **View logs**

   ```bash
   docker-compose logs -f bookings-api
   ```

4. **Stop services**
   ```bash
   docker-compose down
   ```

## How to Run Locally & Test

### Running the Application

1. **Using Docker (Easiest)**

   ```bash
   docker-compose up -d
   # Application will be available at http://localhost:3001
   ```

2. **Manual Setup**
   ```bash
   # Terminal 1: Start PostgreSQL and Redis
   # Terminal 2: Start the application
   npm run dev
   ```

### Testing the API

1. **Register a user**

   ```bash
   curl -X POST http://localhost:3001/api/auth/register \
     -H "Content-Type: application/json" \
     -d '{
       "email": "provider@example.com",
       "password": "password123",
       "role": "provider"
     }'
   ```

2. **Login and get token**

   ```bash
   curl -X POST http://localhost:3001/api/auth/login \
     -H "Content-Type: application/json" \
     -d '{
       "email": "provider@example.com",
       "password": "password123"
     }'
   ```

3. **Create a booking**

   ```bash
   curl -X POST http://localhost:3001/api/bookings \
     -H "Content-Type: application/json" \
     -H "Authorization: Bearer YOUR_JWT_TOKEN" \
     -d '{
       "title": "Test Booking",
       "description": "Test Description",
       "start_time": "2024-12-25T10:00:00Z",
       "end_time": "2024-12-25T11:00:00Z"
     }'
   ```

4. **List bookings**
   ```bash
   curl -X GET "http://localhost:3001/api/bookings?type=upcoming&page=1&limit=10" \
     -H "Authorization: Bearer YOUR_JWT_TOKEN"
   ```

### Running Tests

1. **Unit Tests**

   ```bash
   npm test
   ```

2. **E2E Tests**

   ```bash
   # Make sure test database is set up
   createdb bookings_test_db

   # Run E2E tests
   npm run test:e2e
   ```

3. **Test Coverage**
   ```bash
   npm test -- --coverage
   ```

### WebSocket Testing

1. **Connect to WebSocket**

   ```javascript
   const io = require("socket.io-client");
   const socket = io("http://localhost:3001", {
     auth: {
       token: "YOUR_JWT_TOKEN",
     },
   });

   socket.on("booking:created", (data) => {
     console.log("New booking created:", data);
   });
   ```

### Health Checks

```bash
# Basic health
curl http://localhost:3001/api/health

# Detailed health with dependencies
curl http://localhost:3001/api/health/detailed

# Metrics
curl http://localhost:3001/api/health/metrics
```

## What You'd Improve with +4 Hours

### High Priority Improvements

1. **Enhanced Security**

   - Implement rate limiting with express-rate-limit
   - Add request validation middleware with express-validator
   - Implement API key authentication for service-to-service calls
   - Add CORS configuration for production
   - Implement refresh token mechanism

2. **Better Error Handling & Logging**

   - Structured error responses with error codes
   - Request correlation IDs for tracing
   - Integration with external logging service (ELK stack)
   - Error alerting and monitoring

3. **Database Optimizations**

   - Add database connection pooling configuration
   - Implement database query optimization
   - Add database indexes for performance
   - Database backup and recovery procedures

4. **Enhanced Testing**
   - Increase test coverage to 90%+
   - Add integration tests for Redis and WebSocket functionality
   - Performance testing with load testing tools
   - Contract testing for API consumers

### Medium Priority Improvements

5. **Real-world Notification System**

   - Email notifications using SendGrid/AWS SES
   - SMS notifications using Twilio
   - Push notifications for mobile apps
   - Notification preferences and templates

6. **Advanced Features**

   - Booking conflict detection
   - Recurring bookings support
   - Booking approval workflow
   - Calendar integration (Google Calendar, Outlook)
   - Time zone handling improvements

7. **Monitoring & Observability**

   - Prometheus metrics integration
   - Grafana dashboards
   - Distributed tracing with Jaeger
   - Application Performance Monitoring (APM)

8. **DevOps & Deployment**
   - Kubernetes deployment manifests
   - CI/CD pipeline with GitHub Actions
   - Environment-specific configurations
   - Blue-green deployment strategy

### Nice-to-Have Improvements

9. **API Documentation**

   - OpenAPI/Swagger documentation
   - Postman collection
   - API versioning strategy

10. **Performance Optimizations**

    - Database query optimization
    - Redis clustering for high availability
    - CDN integration for static assets
    - Response compression

11. **Business Logic Enhancements**

    - Booking categories and types
    - Pricing and payment integration
    - Multi-tenant support
    - Booking analytics and reporting

12. **Code Quality**
    - ESLint and Prettier configuration
    - Husky pre-commit hooks
    - Code documentation with JSDoc
    - Dependency vulnerability scanning

## Project Structure

```
bookings-microservice/
├── src/
│   ├── database/
│   │   ├── connection.js      # Database connection
│   │   └── migrate.js         # Migration scripts
│   ├── jobs/
│   │   └── reminderJob.js     # Background job for reminders
│   ├── middleware/
│   │   ├── auth.js            # JWT authentication
│   │   └── socketAuth.js      # WebSocket authentication
│   ├── redis/
│   │   └── connection.js      # Redis connection and utilities
│   ├── routes/
│   │   ├── auth.js            # Authentication routes
│   │   ├── bookings.js        # Booking routes
│   │   └── health.js          # Health check routes
│   ├── utils/
│   │   └── logger.js          # Logging utility
│   └── server.js              # Main application entry
├── tests/
│   ├── unit/                  # Unit tests
│   └── e2e/                   # End-to-end tests
├── logs/                      # Application logs
├── docker-compose.yml         # Docker services
├── Dockerfile                 # Application container
├── package.json               # Dependencies and scripts
└── README.md                  # This file
```

## Contributing

1. Fork the repository
2. Create a feature branch
3. Make your changes
4. Add tests for new functionality
5. Ensure all tests pass
6. Submit a pull request

## License

MIT License - see LICENSE file for details.
