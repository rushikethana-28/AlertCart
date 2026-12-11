const express = require('express');
const rateLimit = require('express-rate-limit');
const router = express.Router();
const {
  getAdminSession,
  getUserSession,
  isAdminLoginConfigured,
  timingSafeEqualString,
} = require('../services/authService');
const {
  addProduct,
  getProducts,
  getProductById,
  updateProduct,
  deleteProduct,
  checkProductNow,
  checkAllProductsNow,
} = require('../controllers/productController');

const scrapeLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => process.env.NODE_ENV === 'test',
  message: {
    success: false,
    message: 'Too many scraping requests. Please wait a few minutes and try again.',
  },
});

/**
 * Require a signed-in user session for all personal product endpoints.
 */
const requireUserAuth = (req, res, next) => {
  const session = getUserSession(req);
  if (!session) {
    return res.status(401).json({
      success: false,
      message: 'Authentication required. Please sign in to manage your tracked products.',
    });
  }
  req.user = session;
  return next();
};

/**
 * Require either an authenticated admin session cookie OR ADMIN_API_KEY on privileged maintenance endpoints.
 */
const requireAdminKey = (req, res, next) => {
  const session = getAdminSession(req);
  if (session) {
    return next();
  }

  const configuredKey = process.env.ADMIN_API_KEY;
  if (!configuredKey && !isAdminLoginConfigured()) {
    return res.status(403).json({
      success: false,
      message: 'This administrative endpoint is disabled (configure ADMIN_EMAIL/ADMIN_PASSWORD or ADMIN_API_KEY).',
    });
  }

  const authHeader = req.get('authorization') || '';
  const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const headerKey = req.get('x-admin-key') || bearer;

  if (configuredKey && headerKey && timingSafeEqualString(headerKey, configuredKey)) {
    return next();
  }

  return res.status(401).json({
    success: false,
    message: 'Unauthorized: please sign in as admin.',
  });
};

// @route   POST /api/products/check-all
// @desc    Protected admin/cron trigger for all tracked products
router.post('/check-all', requireAdminKey, checkAllProductsNow);

// @route   POST /api/products
// @desc    Add new product to track (scoped to signed-in user)
router.post('/', requireUserAuth, scrapeLimiter, addProduct);

// @route   GET /api/products
// @desc    Get all tracked products for signed-in user
router.get('/', requireUserAuth, getProducts);

// @route   GET /api/products/:id
// @desc    Get single product owned by signed-in user
router.get('/:id', requireUserAuth, getProductById);

// @route   PUT /api/products/:id
// @desc    Update product owned by signed-in user
router.put('/:id', requireUserAuth, updateProduct);

// @route   DELETE /api/products/:id
// @desc    Delete product owned by signed-in user
router.delete('/:id', requireUserAuth, deleteProduct);

// @route   POST /api/products/:id/check
// @desc    Manually trigger price check for product owned by signed-in user
router.post('/:id/check', requireUserAuth, scrapeLimiter, checkProductNow);

module.exports = router;
