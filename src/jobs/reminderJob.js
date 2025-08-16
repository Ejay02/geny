const cron = require('node-cron');
const { query } = require('../database/connection');
const { publishBookingEvent } = require('../redis/connection');
const logger = require('../utils/logger');

// Function to send reminder (in a real app, this would integrate with email/SMS service)
const sendReminder = async (booking) => {
  try {
    // In a real application, would integrate with:
    // - Email service (SendGrid, AWS SES, etc.)
    // - SMS service (Twilio, AWS SNS, etc.)
    // - Push notification service
    
    logger.info(`Sending reminder for booking ${booking.id} to user ${booking.user_email}`);
    
    // Simulate sending reminder
    const reminderData = {
      bookingId: booking.id,
      userId: booking.user_id,
      userEmail: booking.user_email,
      title: booking.title,
      startTime: booking.start_time,
      message: `Reminder: Your booking "${booking.title}" starts in 10 minutes at ${new Date(booking.start_time).toLocaleString()}`
    };
    
    // Publish reminder event to Redis for other services to handle
    await publishBookingEvent('booking.reminder_sent', reminderData);
    
    // Mark reminder as sent in database
    await query(
      'UPDATE bookings SET reminder_sent = true WHERE id = $1',
      [booking.id]
    );
    
    logger.info(`Reminder sent successfully for booking ${booking.id}`);
    return true;
  } catch (error) {
    logger.error(`Failed to send reminder for booking ${booking.id}:`, error);
    return false;
  }
};

// Function to process reminders
const processReminders = async () => {
  try {
    // Find bookings that need reminders (10 minutes before start time)
    const tenMinutesFromNow = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes from now
    const fiveMinutesFromNow = new Date(Date.now() + 5 * 60 * 1000);  // 5 minutes from now (buffer)
    
    const result = await query(`
      SELECT b.*, u.email as user_email 
      FROM bookings b
      JOIN users u ON b.user_id = u.id
      WHERE b.start_time BETWEEN $1 AND $2
        AND b.reminder_sent = false
        AND b.status = 'confirmed'
      ORDER BY b.start_time ASC
    `, [fiveMinutesFromNow, tenMinutesFromNow]);
    
    const bookingsToRemind = result.rows;
    
    if (bookingsToRemind.length === 0) {
      logger.debug('No bookings require reminders at this time');
      return;
    }
    
    logger.info(`Processing ${bookingsToRemind.length} booking reminders`);
    
    // Process each booking reminder
    const reminderPromises = bookingsToRemind.map(booking => sendReminder(booking));
    const results = await Promise.allSettled(reminderPromises);
    
    // Log results
    const successful = results.filter(r => r.status === 'fulfilled' && r.value === true).length;
    const failed = results.length - successful;
    
    logger.info(`Reminder processing completed: ${successful} successful, ${failed} failed`);
    
  } catch (error) {
    logger.error('Error processing reminders:', error);
  }
};

// Function to clean up old completed bookings (optional maintenance task)
const cleanupOldBookings = async () => {
  try {
    // Delete completed bookings older than 30 days
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    
    const result = await query(`
      DELETE FROM bookings 
      WHERE status = 'completed' 
        AND end_time < $1
    `, [thirtyDaysAgo]);
    
    if (result.rowCount > 0) {
      logger.info(`Cleaned up ${result.rowCount} old completed bookings`);
    }
  } catch (error) {
    logger.error('Error cleaning up old bookings:', error);
  }
};

// Start the reminder job
const startReminderJob = () => {
  // Run every minute to check for reminders
  const reminderJob = cron.schedule('* * * * *', async () => {
    logger.debug('Running reminder job...');
    await processReminders();
  }, {
    scheduled: false,
    timezone: 'UTC'
  });
  
  // Run cleanup job daily at 2 AM UTC
  const cleanupJob = cron.schedule('0 2 * * *', async () => {
    logger.info('Running cleanup job...');
    await cleanupOldBookings();
  }, {
    scheduled: false,
    timezone: 'UTC'
  });
  
  // Start the jobs
  reminderJob.start();
  cleanupJob.start();
  
  logger.info('Background jobs started:');
  logger.info('- Reminder job: Every minute');
  logger.info('- Cleanup job: Daily at 2 AM UTC');
  
  return { reminderJob, cleanupJob };
};

// Stop all jobs (for graceful shutdown)
const stopJobs = () => {
  cron.getTasks().forEach((task) => {
    task.stop();
  });
  logger.info('All background jobs stopped');
};

// Handle graceful shutdown
process.on('SIGTERM', stopJobs);
process.on('SIGINT', stopJobs);

module.exports = {
  startReminderJob,
  stopJobs,
  processReminders,
  cleanupOldBookings
};