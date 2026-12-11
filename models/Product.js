const net = require('node:net');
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

const BLOCKED_LOCAL_SUFFIXES = ['.local', '.internal', '.localhost', '.lan', '.home', '.corp', '.arpa'];
const SECOND_LEVEL_TLDS = new Set(['co', 'com', 'org', 'net', 'gov', 'edu', 'ac', 'in']);

const matchesDomain = (host, domain) => host === domain || host.endsWith(`.${domain}`);

const extractStoreSlug = (host) => {
  const parts = host.split('.').filter(Boolean);
  if (parts.length < 2) return 'web';
  const sld = parts[parts.length - 2];
  if (parts.length >= 3 && SECOND_LEVEL_TLDS.has(sld) && parts[parts.length - 1].length === 2) {
    return parts[parts.length - 3].replace(/[^a-z0-9-]/g, '') || 'web';
  }
  return sld.replace(/[^a-z0-9-]/g, '') || 'web';
};

/**
 * Detect e-commerce platform slug from any valid public HTTP(S) URL while rejecting SSRF-unsafe URLs.
 * Returns 'unknown' for invalid, private, local, or unsafe URLs.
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
    if (!host || host === 'localhost' || net.isIP(host) !== 0 || host.includes(':')) {
      return 'unknown';
    }
    if (!host.includes('.')) {
      return 'unknown';
    }
    if (BLOCKED_LOCAL_SUFFIXES.some((suffix) => host.endsWith(suffix))) {
      return 'unknown';
    }

    const labels = host.split('.');
    const tld = labels[labels.length - 1];
    if (!/^[a-z]{2,24}$/.test(tld)) {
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

    return extractStoreSlug(host);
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
  ownerId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
    index: true,
  },
  platform: {
    type: String,
    trim: true,
    lowercase: true,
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
