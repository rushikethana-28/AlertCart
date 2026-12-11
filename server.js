require('dotenv').config();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const path = require('path');
const mongoose = require('mongoose');
const { connectDB, isDBConnected } = require('./config/db');
const productRoutes = require('./routes/productRoutes');
const authRoutes = require('./routes/authRoutes');
const { isEmailConfigured } = require('./services/emailService');
const { isAdminLoginConfigured } = require('./services/authService');
const { isScraperApiConfigured } = require('./services/scraper');
const { startPriceChecker, stopPriceChecker } = require('./services/priceChecker');

const app = express();
const PORT = parseInt(process.env.PORT || '3000', 10);

// Trust reverse proxy headers (Render, Nginx, etc.)
app.set('trust proxy', 1);

// Security headers (permit existing inline onclick handlers in dashboard)
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        ...helmet.contentSecurityPolicy.getDefaultDirectives(),
        'script-src-attr': ["'unsafe-inline'"],
      },
    },
  })
);

// Configure CORS (restrict via CORS_ORIGIN if provided)
const corsOrigin = process.env.CORS_ORIGIN;
const corsOptions = corsOrigin
  ? {
      origin: corsOrigin.split(',').map((o) => o.trim()).filter(Boolean),
    }
  : undefined;

app.use(cors(corsOptions));
app.use(express.json({ limit: '100kb' }));
app.use(express.urlencoded({ extended: true, limit: '100kb' }));

// Global API rate limiter
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => process.env.NODE_ENV === 'test',
  message: {
    success: false,
    message: 'Too many requests from this IP, please try again later.',
  },
});

// Serve static frontend files
app.use(express.static(path.join(__dirname, 'public')));

// API Routes
app.use('/api/auth', apiLimiter, authRoutes);
app.use('/api/products', apiLimiter, productRoutes);

// Health check endpoint
app.get('/health', (req, res) => {
  const dbConnected = isDBConnected();
  res.status(dbConnected ? 200 : 503).json({
    status: dbConnected ? 'OK' : 'DEGRADED',
    service: 'AlertCart',
    database: dbConnected ? 'connected' : 'disconnected',
    emailConfigured: isEmailConfigured(),
    adminLoginConfigured: isAdminLoginConfigured(),
    scraperApiConfigured: isScraperApiConfigured(),
    cronEnabled: process.env.ENABLE_CRON !== 'false',
    cronSchedule: process.env.CRON_SCHEDULE || '0 */6 * * *',
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
  });
});

// Return JSON 404 for unmatched API routes instead of SPA HTML
app.use('/api', (req, res) => {
  res.status(404).json({ success: false, message: 'API endpoint not found.' });
});

// Catch-all: serve frontend for any other route
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Centralized error handler (e.g., invalid JSON body)
app.use((err, req, res, next) => {
  if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
    return res.status(400).json({ success: false, message: 'Invalid JSON payload.' });
  }
  console.error('Unhandled server error:', err);
  res.status(err.status || 500).json({
    success: false,
    message: process.env.NODE_ENV === 'production' ? 'Internal server error.' : err.message,
  });
});

let server = null;

const shutdown = async (signal) => {
  console.log(`\n🛑 Received ${signal}. Shutting down gracefully...`);
  stopPriceChecker();
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  if (mongoose.connection.readyState !== 0) {
    await mongoose.connection.close();
  }
  process.exit(0);
};

const startServer = async () => {
  try {
    await connectDB();

    server = app.listen(PORT, () => {
      console.log(`\n🚀 AlertCart server running on port ${PORT}`);
      console.log(`📊 Dashboard: http://localhost:${PORT}`);
      console.log(`🔌 API:       http://localhost:${PORT}/api/products`);
      console.log(`❤️  Health:    http://localhost:${PORT}/health\n`);

      startPriceChecker();
    });

    process.on('SIGTERM', () => shutdown('SIGTERM'));
    process.on('SIGINT', () => shutdown('SIGINT'));

    return server;
  } catch (err) {
    console.error('❌ Failed to start AlertCart server:', err.message);
    process.exit(1);
  }
};

if (require.main === module) {
  startServer();
}

module.exports = { app, startServer };
