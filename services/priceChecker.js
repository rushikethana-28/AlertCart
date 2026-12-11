const cron = require('node-cron');
const Product = require('../models/Product');
const { isDBConnected } = require('../config/db');
const { scrapePrice } = require('./scraper');
const { sendPriceDropEmail } = require('./emailService');

const MAX_HISTORY_ENTRIES = 100;
const DEFAULT_CRON_SCHEDULE = '0 */6 * * *';

let isRunning = false;
let scheduledTask = null;
let initialTimer = null;

/**
 * Record a price point into a product's priceHistory array (capped to MAX_HISTORY_ENTRIES).
 */
const appendPriceHistory = (product, price, checkedAt) => {
  if (!Array.isArray(product.priceHistory)) {
    product.priceHistory = [];
  }
  product.priceHistory.push({ price, checkedAt });
  if (product.priceHistory.length > MAX_HISTORY_ENTRIES) {
    product.priceHistory = product.priceHistory.slice(-MAX_HISTORY_ENTRIES);
  }
};

/**
 * Evaluate price drop state and trigger email alert once per drop cycle.
 */
const evaluatePriceDrop = async (product) => {
  let emailSent = false;

  if (product.currentPrice === null || product.currentPrice === undefined) {
    return { emailSent };
  }

  if (product.currentPrice <= product.targetPrice) {
    if (!product.notified) {
      console.log(`  🎉 PRICE DROP! Sending alert to ${product.userEmail}...`);
      emailSent = await sendPriceDropEmail(product);
      if (emailSent) {
        product.notified = true;
      }
    } else {
      console.log('     Price still at/below target; alert already sent.');
    }
  } else if (product.notified) {
    // Reset notified flag if price rises above target again so the next drop triggers an alert
    product.notified = false;
    console.log('     Price rose above target; alert flag reset.');
  }

  return { emailSent };
};

/**
 * Scrape and update a single product, maintaining price history and alert state.
 */
const checkSingleProduct = async (product) => {
  const { name: scrapedName, price: currentPrice } = await scrapePrice(product.productURL);
  const now = new Date();

  product.currentPrice = currentPrice;
  product.lastChecked = now;
  product.lastError = null;
  appendPriceHistory(product, currentPrice, now);

  if (!product.name || product.name === 'Unknown' || product.name === 'Unknown Product') {
    product.name = scrapedName;
  }

  const { emailSent } = await evaluatePriceDrop(product);
  await product.save();

  return { product, emailSent };
};

/**
 * Check all tracked products and send alerts if price drops to or below target.
 */
const checkAllPrices = async () => {
  if (isRunning) {
    console.log('⏳ Price check already in progress, skipping overlapping run.');
    return;
  }

  if (!isDBConnected()) {
    console.warn('⚠️  Database not connected; skipping scheduled price check.');
    return;
  }

  isRunning = true;
  console.log(`\n⏰ [${new Date().toISOString()}] Starting price check for all products...`);

  try {
    const products = await Product.find({});
    if (!products.length) {
      console.log('ℹ️  No products to check.');
      return;
    }

    console.log(`📦 Checking ${products.length} product(s)...`);

    for (const product of products) {
      try {
        console.log(`  🔍 Checking: ${product.name} (${product.platform})`);
        await checkSingleProduct(product);
        console.log(`     Current Price: ₹${product.currentPrice} | Target: ₹${product.targetPrice}`);
      } catch (err) {
        console.error(`  ❌ Error checking ${product.name}: ${err.message}`);
        product.lastChecked = new Date();
        product.lastError = err.message;
        try {
          await product.save();
        } catch (saveErr) {
          console.error(`  ❌ Failed to save error state for ${product.name}: ${saveErr.message}`);
        }
      }
    }

    console.log('✅ Price check complete.\n');
  } catch (err) {
    console.error('❌ Failed to fetch products from DB:', err.message);
  } finally {
    isRunning = false;
  }
};

/**
 * Start the cron scheduler (single-instance safe).
 */
const startPriceChecker = () => {
  if (process.env.ENABLE_CRON === 'false') {
    console.log('⏸️  Cron price checker disabled (ENABLE_CRON=false).');
    return null;
  }

  if (process.env.NODE_APP_INSTANCE && process.env.NODE_APP_INSTANCE !== '0') {
    console.log(`⏸️  Skipping cron on secondary worker instance (${process.env.NODE_APP_INSTANCE}).`);
    return null;
  }

  if (scheduledTask) {
    return scheduledTask;
  }

  let schedule = process.env.CRON_SCHEDULE || DEFAULT_CRON_SCHEDULE;
  if (!cron.validate(schedule)) {
    console.warn(`⚠️  Invalid CRON_SCHEDULE "${schedule}", falling back to "${DEFAULT_CRON_SCHEDULE}".`);
    schedule = DEFAULT_CRON_SCHEDULE;
  }

  console.log(`🕐 Price checker scheduled: "${schedule}"`);
  scheduledTask = cron.schedule(schedule, checkAllPrices);

  if (process.env.RUN_INITIAL_CHECK !== 'false') {
    initialTimer = setTimeout(() => {
      console.log('🚀 Running initial price check...');
      checkAllPrices();
    }, 10000);
    initialTimer.unref();
  }

  return scheduledTask;
};

/**
 * Stop the cron scheduler cleanly during shutdown.
 */
const stopPriceChecker = () => {
  if (initialTimer) {
    clearTimeout(initialTimer);
    initialTimer = null;
  }
  if (scheduledTask) {
    scheduledTask.stop();
    scheduledTask = null;
  }
};

module.exports = {
  startPriceChecker,
  stopPriceChecker,
  checkAllPrices,
  checkSingleProduct,
  evaluatePriceDrop,
  appendPriceHistory,
};
