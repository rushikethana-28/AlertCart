const express = require('express');
const rateLimit = require('express-rate-limit');
const User = require('../models/User');
const Product = require('../models/Product');
const {
  COOKIE_NAME,
  USER_COOKIE_NAME,
  SESSION_TTL_MS,
  USER_SESSION_TTL_MS,
  isAdminLoginConfigured,
  isAdminEmailMatch,
  verifyAdminCredentials,
  createAdminSessionToken,
  getAdminSession,
  createUserSessionToken,
  getUserSession,
} = require('../services/authService');

const router = express.Router();
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => process.env.NODE_ENV === 'test',
  message: {
    success: false,
    message: 'Too many login attempts. Please wait a few minutes and try again.',
  },
});

const getCookieOptions = (req, maxAge) => ({
  httpOnly: true,
  sameSite: 'lax',
  secure: process.env.NODE_ENV === 'production' && (req.secure || req.get('x-forwarded-proto') === 'https'),
  maxAge,
  path: '/',
});

const claimLegacyProducts = async (user) => {
  try {
    await Product.updateMany(
      { ownerId: null, userEmail: user.email },
      { $set: { ownerId: user._id } }
    );
  } catch (err) {
    console.warn('Could not claim legacy products:', err.message);
  }
};

// @route   GET /api/auth/me
// @desc    Get current signed-in user session
router.get('/me', (req, res) => {
  const session = getUserSession(req);
  if (!session) {
    return res.json({ success: true, authenticated: false, user: null });
  }
  const isAdmin = Boolean(getAdminSession(req)) || isAdminEmailMatch(session.email);
  return res.json({
    success: true,
    authenticated: true,
    user: {
      id: session.userId,
      name: session.name,
      email: session.email,
      isAdmin,
    },
  });
});

// @route   POST /api/auth/register
// @desc    Create a user account and start a signed session
router.post('/register', loginLimiter, async (req, res) => {
  try {
    const { name, email, password } = req.body || {};
    const cleanName = String(name ?? '').trim();
    const cleanEmail = String(email ?? '').trim().toLowerCase();
    const rawPass = String(password ?? '');

    if (cleanName.length < 2) {
      return res.status(400).json({ success: false, message: 'Name must be at least 2 characters.' });
    }
    if (!EMAIL_REGEX.test(cleanEmail)) {
      return res.status(400).json({ success: false, message: 'Please provide a valid email address.' });
    }
    if (rawPass.length < 6) {
      return res.status(400).json({ success: false, message: 'Password must be at least 6 characters.' });
    }

    const existing = await User.findOne({ email: cleanEmail });
    if (existing) {
      return res.status(409).json({ success: false, message: 'An account with this email already exists.' });
    }

    const user = await User.create({
      name: cleanName,
      email: cleanEmail,
      passwordHash: User.hashPassword(rawPass),
    });

    await claimLegacyProducts(user);

    const token = createUserSessionToken(user);
    res.cookie(USER_COOKIE_NAME, token, getCookieOptions(req, USER_SESSION_TTL_MS));

    return res.status(201).json({
      success: true,
      message: 'Account created successfully!',
      user: {
        id: String(user._id),
        name: user.name,
        email: user.email,
        isAdmin: isAdminEmailMatch(user.email),
      },
    });
  } catch (err) {
    console.error('register error:', err.message);
    return res.status(500).json({ success: false, message: 'Registration failed.' });
  }
});

// @route   POST /api/auth/user-login
// @desc    Sign in to an existing user account (or directly with configured ADMIN_EMAIL + ADMIN_PASSWORD)
router.post('/user-login', loginLimiter, async (req, res) => {
  try {
    const { email, password } = req.body || {};
    const cleanEmail = String(email ?? '').trim().toLowerCase();
    const rawPass = String(password ?? '');

    if (!cleanEmail || !rawPass) {
      return res.status(400).json({ success: false, message: 'Email and password are required.' });
    }

    const adminMatch = verifyAdminCredentials(cleanEmail, rawPass);
    let user = await User.findOne({ email: cleanEmail });

    if (adminMatch) {
      if (!user) {
        user = await User.create({
          name: 'Admin',
          email: cleanEmail,
          passwordHash: User.hashPassword(rawPass),
        });
      }
      const adminToken = createAdminSessionToken(cleanEmail);
      res.cookie(COOKIE_NAME, adminToken, getCookieOptions(req, SESSION_TTL_MS));
    } else if (!user || !User.verifyPassword(rawPass, user.passwordHash)) {
      return res.status(401).json({ success: false, message: 'Invalid email or password.' });
    }

    await claimLegacyProducts(user);

    const token = createUserSessionToken(user);
    res.cookie(USER_COOKIE_NAME, token, getCookieOptions(req, USER_SESSION_TTL_MS));

    return res.json({
      success: true,
      message: 'Signed in successfully!',
      user: {
        id: String(user._id),
        name: user.name,
        email: user.email,
        isAdmin: adminMatch || isAdminEmailMatch(user.email),
      },
    });
  } catch (err) {
    console.error('user-login error:', err.message);
    return res.status(500).json({ success: false, message: 'Login failed.' });
  }
});

// @route   POST /api/auth/user-logout
// @desc    Sign out user and admin sessions
router.post('/user-logout', (req, res) => {
  res.clearCookie(USER_COOKIE_NAME, { path: '/' });
  res.clearCookie(COOKIE_NAME, { path: '/' });
  res.json({ success: true, message: 'Signed out.' });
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
  res.cookie(COOKIE_NAME, token, getCookieOptions(req, SESSION_TTL_MS));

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
