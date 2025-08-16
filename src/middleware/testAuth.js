const jwt = require("jsonwebtoken");
const { testQuery } = require("../database/testConnection");
const logger = require("../utils/logger");

const authenticateToken = async (req, res, next) => {
  try {
    const authHeader = req.headers["authorization"];
    const token = authHeader && authHeader.split(" ")[1]; // Bearer TOKEN

    if (!token) {
      return res.status(401).json({ error: "Access token required" });
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    // Fetch user details from test database
    const result = await testQuery(
      "SELECT id, email, role FROM users WHERE id = $1",
      [decoded.userId]
    );

    if (result.rows.length === 0) {
      return res.status(401).json({ error: "Invalid token - user not found" });
    }

    req.user = result.rows[0];
    next();
  } catch (error) {
    if (error.name === "JsonWebTokenError") {
      return res.status(401).json({ error: "Invalid token" });
    }
    if (error.name === "TokenExpiredError") {
      return res.status(401).json({ error: "Token expired" });
    }

    logger.error("Authentication error:", error);
    return res.status(500).json({ error: "Authentication failed" });
  }
};

const requireRole = (roles) => {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: "Authentication required" });
    }

    const userRole = req.user.role;
    const allowedRoles = Array.isArray(roles) ? roles : [roles];

    if (!allowedRoles.includes(userRole)) {
      return res.status(403).json({
        error: "Insufficient permissions",
        required: allowedRoles,
        current: userRole,
      });
    }

    next();
  };
};

// Middleware to check if user can access booking (using test database)
const canAccessBooking = async (req, res, next) => {
  try {
    const bookingId = req.params.id;
    const userId = req.user.id;
    const userRole = req.user.role;

    // Admins can access all bookings
    if (userRole === "admin") {
      return next();
    }

    // Providers can only access their own bookings
    const result = await testQuery("SELECT user_id FROM bookings WHERE id = $1", [
      bookingId,
    ]);

    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Booking not found" });
    }

    if (result.rows[0].user_id !== userId) {
      return res.status(403).json({ error: "Access denied to this booking" });
    }

    next();
  } catch (error) {
    logger.error("Booking access check error:", error);
    return res.status(500).json({ error: "Access check failed" });
  }
};

module.exports = {
  authenticateToken,
  requireRole,
  canAccessBooking,
};