const mongoose = require('mongoose');
const Product = require('../models/Product');
const { scrapePrice, extractFallbackNameFromUrl } = require('../services/scraper');
const {
  appendPriceHistory,
  evaluatePriceDrop,
  checkSingleProduct,
  checkAllPrices,
} = require('../services/priceChecker');

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const isValidObjectId = (id) => mongoose.Types.ObjectId.isValid(id);

/**
 * POST /api/products
 * Add a new product to track
 */
const addProduct = async (req, res) => {
  try {
    const { productURL, targetPrice, userEmail } = req.body;

    if (!productURL || targetPrice === undefined || targetPrice === null || targetPrice === '' || !userEmail) {
      return res.status(400).json({
        success: false,
        message: 'productURL, targetPrice, and userEmail are required.',
      });
    }

    const parsedTarget = Number(targetPrice);
    if (!Number.isFinite(parsedTarget) || parsedTarget <= 0) {
      return res.status(400).json({
        success: false,
        message: 'targetPrice must be a positive number.',
      });
    }

    const cleanEmail = String(userEmail).trim().toLowerCase();
    if (!EMAIL_REGEX.test(cleanEmail)) {
      return res.status(400).json({
        success: false,
        message: 'Please provide a valid email address.',
      });
    }

    const cleanUrl = String(productURL).trim();
    const platform = Product.detectPlatform(cleanUrl);
    if (platform === 'unknown') {
      return res.status(400).json({
        success: false,
        message: 'Please enter a valid public HTTP(S) product URL.',
      });
    }

    // Scrape name and current price immediately
    let name = extractFallbackNameFromUrl(
      cleanUrl,
      platform.charAt(0).toUpperCase() + platform.slice(1)
    );
    let currentPrice = null;
    let lastChecked = null;
    let lastError = null;

    try {
      const scraped = await scrapePrice(cleanUrl);
      name = scraped.name;
      currentPrice = scraped.price;
      lastChecked = new Date();
    } catch (scrapeErr) {
      lastError = scrapeErr.message;
      console.warn('⚠️  Initial scrape failed, saving with no price:', scrapeErr.message);
    }

    const product = new Product({
      name,
      productURL: cleanUrl,
      targetPrice: parsedTarget,
      currentPrice,
      userEmail: cleanEmail,
      ownerId: req.user.userId,
      platform,
      lastChecked,
      lastError,
    });

    if (currentPrice !== null) {
      appendPriceHistory(product, currentPrice, lastChecked);
      await evaluatePriceDrop(product);
    }

    await product.save();

    res.status(201).json({
      success: true,
      message: lastError
        ? 'Product added! Initial price check could not retrieve price right now and will retry automatically.'
        : 'Product added successfully!',
      scrapeWarning: lastError,
      data: product,
    });
  } catch (err) {
    console.error('addProduct error:', err.message);
    res.status(500).json({ success: false, message: err.message });
  }
};

/**
 * GET /api/products
 * Get all tracked products
 */
const getProducts = async (req, res) => {
  try {
    const products = await Product.find({ ownerId: req.user.userId }).sort({ createdAt: -1 });
    res.status(200).json({ success: true, count: products.length, data: products });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

/**
 * GET /api/products/:id
 * Get single product
 */
const getProductById = async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid product ID.' });
    }
    const product = await Product.findOne({ _id: req.params.id, ownerId: req.user.userId });
    if (!product) {
      return res.status(404).json({ success: false, message: 'Product not found.' });
    }
    res.status(200).json({ success: true, data: product });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

/**
 * PUT /api/products/:id
 * Update target price, email, or manual current price while preserving notified status when alert conditions are unchanged
 */
const updateProduct = async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid product ID.' });
    }

    const existing = await Product.findOne({ _id: req.params.id, ownerId: req.user.userId });
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Product not found.' });
    }

    const { targetPrice, userEmail, currentPrice } = req.body;
    let hasChanges = false;
    let shouldResetNotified = false;

    if (targetPrice !== undefined && targetPrice !== '') {
      const parsedTarget = Number(targetPrice);
      if (!Number.isFinite(parsedTarget) || parsedTarget <= 0) {
        return res.status(400).json({
          success: false,
          message: 'targetPrice must be a positive number.',
        });
      }
      if (parsedTarget !== existing.targetPrice) {
        existing.targetPrice = parsedTarget;
        shouldResetNotified = true;
      }
      hasChanges = true;
    }

    if (userEmail !== undefined && userEmail !== '') {
      const cleanEmail = String(userEmail).trim().toLowerCase();
      if (!EMAIL_REGEX.test(cleanEmail)) {
        return res.status(400).json({
          success: false,
          message: 'Please provide a valid email address.',
        });
      }
      if (cleanEmail !== existing.userEmail) {
        existing.userEmail = cleanEmail;
        shouldResetNotified = true;
      }
      hasChanges = true;
    }

    let parsedCurrent = null;
    if (currentPrice !== undefined && currentPrice !== null && currentPrice !== '') {
      parsedCurrent = Number(currentPrice);
      if (!Number.isFinite(parsedCurrent) || parsedCurrent < 0) {
        return res.status(400).json({
          success: false,
          message: 'currentPrice must be a non-negative number.',
        });
      }
      hasChanges = true;
    }

    if (!hasChanges) {
      return res.status(400).json({
        success: false,
        message: 'Provide targetPrice, userEmail, or currentPrice to update.',
      });
    }

    if (shouldResetNotified) {
      existing.notified = false;
    }

    let emailSent = false;
    if (parsedCurrent !== null) {
      const now = new Date();
      existing.currentPrice = parsedCurrent;
      existing.lastChecked = now;
      existing.lastError = null;
      appendPriceHistory(existing, parsedCurrent, now);
      const dropResult = await evaluatePriceDrop(existing);
      emailSent = dropResult.emailSent;
    }

    await existing.save();

    res.status(200).json({
      success: true,
      message: emailSent ? 'Product updated and price drop alert sent!' : 'Product updated.',
      data: existing,
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

/**
 * DELETE /api/products/:id
 * Remove a product
 */
const deleteProduct = async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid product ID.' });
    }
    const product = await Product.findOneAndDelete({ _id: req.params.id, ownerId: req.user.userId });
    if (!product) {
      return res.status(404).json({ success: false, message: 'Product not found.' });
    }
    res.status(200).json({ success: true, message: 'Product deleted successfully.' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

/**
 * POST /api/products/:id/check
 * Manually trigger price check for one product
 */
const checkProductNow = async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid product ID.' });
    }

    const product = await Product.findOne({ _id: req.params.id, ownerId: req.user.userId });
    if (!product) {
      return res.status(404).json({ success: false, message: 'Product not found.' });
    }

    try {
      const { product: updated, emailSent } = await checkSingleProduct(product);
      const alertMsg = emailSent ? ' (Price drop alert sent!)' : '';
      return res.status(200).json({
        success: true,
        message: `Price checked! Current price: ₹${updated.currentPrice}${alertMsg}`,
        data: updated,
      });
    } catch (scrapeErr) {
      product.lastChecked = new Date();
      product.lastError = scrapeErr.message;
      await product.save();
      return res.status(502).json({
        success: false,
        message: scrapeErr.message,
        data: product,
      });
    }
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

/**
 * POST /api/products/check-all
 * Protected admin/cron endpoint to trigger a full check cycle on demand
 */
const checkAllProductsNow = async (req, res) => {
  try {
    await checkAllPrices();
    res.status(200).json({
      success: true,
      message: 'Price check cycle completed.',
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

module.exports = {
  addProduct,
  getProducts,
  getProductById,
  updateProduct,
  deleteProduct,
  checkProductNow,
  checkAllProductsNow,
};
