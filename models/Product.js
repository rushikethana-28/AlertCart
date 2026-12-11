const mongoose = require('mongoose');

const AMAZON_HOSTS = new Set([
  'amazon.in',
  'amazon.com',
  'amazon.co.uk',
  'amazon.de',
  'amazon.fr',
  'amazon.es',
  'amazon.it',
  'amazon.ca',
  'amazon.com.au',
  'amazon.co.jp',
  'amazon.ae',
  'amazon.sg',
  'amazon.nl',
  'amazon.se',
  'amazon.pl',
  'amazon.sa',
  'amazon.com.br',
  'amazon.com.mx',
  'amazon.com.tr',
  'amzn.in',
  'amzn.to',
  'a.co',
]);

const matchesDomain = (host, domain) => host === domain || host.endsWith(`.${domain}`);

/**
 * Detect supported e-commerce platform from a product URL while rejecting SSRF-unsafe URLs.
 */
const detectPlatform = (rawUrl) => {
  try {
    const parsed = new URL(String(rawUrl).trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return 'unknown';
    }
    if (parsed.username || parsed.password) {
      return 'unknown';
    }
    if (parsed.port && parsed.port !== '80' && parsed.port !== '443') {
      return 'unknown';
    }

    const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
    if (!host || host === 'localhost' || /^[\d.]+$/.test(host) || host.includes(':')) {
      return 'unknown';
    }

    for (const domain of AMAZON_HOSTS) {
      if (matchesDomain(host, domain)) {
        return 'amazon';
      }
    }

    if (matchesDomain(host, 'flipkart.com') || host === 'fkrt.it') {
      return 'flipkart';
    }

    return 'unknown';
  } catch {
    return 'unknown';
  }
};

const priceHistorySchema = new mongoose.Schema(
  {
    price: {
      type: Number,
      required: true,
      min: [0, 'Price must be non-negative'],
    },
    checkedAt: {
      type: Date,
      default: Date.now,
    },
  },
  { _id: false }
);

const productSchema = new mongoose.Schema({
  name: {
    type: String,
    required: [true, 'Product name is required'],
    trim: true,
  },
  productURL: {
    type: String,
    required: [true, 'Product URL is required'],
    trim: true,
  },
  targetPrice: {
    type: Number,
    required: [true, 'Target price is required'],
    min: [0, 'Target price must be positive'],
  },
  currentPrice: {
    type: Number,
    default: null,
  },
  priceHistory: {
    type: [priceHistorySchema],
    default: [],
  },
  userEmail: {
    type: String,
    required: [true, 'User email is required'],
    trim: true,
    lowercase: true,
  },
  platform: {
    type: String,
    enum: ['amazon', 'flipkart', 'unknown'],
    default: 'unknown',
  },
  notified: {
    type: Boolean,
    default: false,
  },
  lastChecked: {
    type: Date,
    default: null,
  },
  lastError: {
    type: String,
    default: null,
  },
  createdAt: {
    type: Date,
    default: Date.now,
  },
});

productSchema.index({ userEmail: 1 });
productSchema.index({ platform: 1 });
productSchema.index({ notified: 1 });
productSchema.index({ createdAt: -1 });

// Detect platform from URL before saving
productSchema.pre('save', function (next) {
  this.platform = detectPlatform(this.productURL);
  next();
});

const Product = mongoose.model('Product', productSchema);
Product.detectPlatform = detectPlatform;

module.exports = Product;
