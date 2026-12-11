const crypto = require('node:crypto');
const express = require('express');
const rateLimit = require('express-rate-limit');
const router = express.Router();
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

const constantTimeEqual = (a, b) => {
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
};

/**
 * Require ADMIN_API_KEY on privileged maintenance endpoints (fails closed if not set).
 */
const requireAdminKey = (req, res, next) => {
  const configuredKey = process.env.ADMIN_API_KEY;
  if (!configuredKey) {
    return res.status(403).json({
      success: false,
      message: 'This administrative endpoint is disabled (ADMIN_API_KEY not configured).',
    });
  }

  const authHeader = req.get('authorization') || '';
  const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const headerKey = req.get('x-admin-key') || bearer;

  if (!headerKey || !constantTimeEqual(headerKey, configuredKey)) {
    return res.status(401).json({
      success: false,
      message: 'Unauthorized: valid admin API key required.',
    });
  }

  return next();
};

/**
 * Optional API mutation guard when API_AUTH_TOKEN is explicitly configured.
 */
const optionalMutationAuth = (req, res, next) => {
  const token = process.env.API_AUTH_TOKEN;
  if (!token) return next();

  const authHeader = req.get('authorization') || '';
  const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const provided = req.get('x-api-key') || bearer;

  if (!provided || !constantTimeEqual(provided, token)) {
    return res.status(401).json({
      success: false,
      message: 'Unauthorized: valid API token required.',
    });
  }

  return next();
};

// @route   POST /api/products/check-all
// @desc    Protected admin/cron trigger for all tracked products
router.post('/check-all', requireAdminKey, checkAllProductsNow);

// @route   POST /api/products
// @desc    Add new product to track
router.post('/', optionalMutationAuth, scrapeLimiter, addProduct);

// @route   GET /api/products
// @desc    Get all tracked products
router.get('/', getProducts);

// @route   GET /api/products/:id
// @desc    Get single product
router.get('/:id', getProductById);

// @route   PUT /api/products/:id
// @desc    Update product (target price / email)
router.put('/:id', optionalMutationAuth, updateProduct);

// @route   DELETE /api/products/:id
// @desc    Delete product
router.delete('/:id', optionalMutationAuth, deleteProduct);

// @route   POST /api/products/:id/check
// @desc    Manually trigger price check
router.post('/:id/check', optionalMutationAuth, scrapeLimiter, checkProductNow);

module.exports = router;
