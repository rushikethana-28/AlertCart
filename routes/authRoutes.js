const express = require('express');
const rateLimit = require('express-rate-limit');
const {
  COOKIE_NAME,
  SESSION_TTL_MS,
  isAdminLoginConfigured,
  verifyAdminCredentials,
  createAdminSessionToken,
  getAdminSession,
} = require('../services/authService');

const router = express.Router();

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => process.env.NODE_ENV === 'test',
  message: {
    success: false,
    message: 'Too many login attempts. Please wait a few minutes and try again.',
  },
});

const getCookieOptions = (req) => ({
  httpOnly: true,
  sameSite: 'lax',
  secure: process.env.NODE_ENV === 'production' && (req.secure || req.get('x-forwarded-proto') === 'https'),
  maxAge: SESSION_TTL_MS,
  path: '/',
});

// @route   GET /api/auth/status
// @desc    Check admin login configuration and current session status
router.get('/status', (req, res) => {
  const session = getAdminSession(req);
  res.json({
    success: true,
    configured: isAdminLoginConfigured(),
    authenticated: Boolean(session),
    adminEmail: session ? session.email : null,
  });
});

// @route   POST /api/auth/login
// @desc    Sign in as admin using ADMIN_EMAIL and ADMIN_PASSWORD
router.post('/login', loginLimiter, (req, res) => {
  if (!isAdminLoginConfigured()) {
    return res.status(403).json({
      success: false,
      message: 'Admin login is not configured on the server (set ADMIN_EMAIL and ADMIN_PASSWORD).',
    });
  }

  const { email, password } = req.body || {};
  if (!email || !password) {
    return res.status(400).json({
      success: false,
      message: 'Email and password are required.',
    });
  }

  if (!verifyAdminCredentials(email, password)) {
    return res.status(401).json({
      success: false,
      message: 'Invalid admin email or password.',
    });
  }

  const token = createAdminSessionToken(email);
  res.cookie(COOKIE_NAME, token, getCookieOptions(req));

  return res.json({
    success: true,
    message: 'Signed in as admin.',
    adminEmail: String(email).trim().toLowerCase(),
  });
});

// @route   POST /api/auth/logout
// @desc    Sign out of admin session
router.post('/logout', (req, res) => {
  res.clearCookie(COOKIE_NAME, { path: '/' });
  res.json({ success: true, message: 'Signed out.' });
});

module.exports = router;
