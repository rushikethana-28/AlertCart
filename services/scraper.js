const dns = require('node:dns').promises;
const net = require('node:net');
const axios = require('axios');
const cheerio = require('cheerio');
const { detectPlatform } = require('../models/Product');

const MAX_REDIRECTS = 5;
const SCRAPER_API_PLACEHOLDERS = new Set(['', 'your_scraperapi_key']);

const isScraperApiConfigured = () => {
  const key = process.env.SCRAPER_API_KEY;
  return Boolean(key && !SCRAPER_API_PLACEHOLDERS.has(String(key).trim()));
};

// Common browser headers to avoid false-positive bot filtering
const HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
    '(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  'Accept-Language': 'en-IN,en-US;q=0.9,en;q=0.8',
  Accept:
    'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
  'Accept-Encoding': 'gzip, deflate, br',
  'Cache-Control': 'no-cache',
  'Upgrade-Insecure-Requests': '1',
};

const formatPlatformLabel = (platform) => {
  if (!platform || platform === 'unknown') return 'Store';
  return platform.charAt(0).toUpperCase() + platform.slice(1);
};

/**
 * Check whether an IPv4 or IPv6 address belongs to a private, loopback, or reserved range.
 */
const isPrivateIp = (ip) => {
  if (!ip) return true;
  const cleaned = ip.replace(/^::ffff:/i, '');
  const version = net.isIP(cleaned);

  if (version === 4) {
    const parts = cleaned.split('.').map(Number);
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true; // Link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a >= 224) return true; // Multicast / reserved
    return false;
  }

  if (version === 6) {
    const lower = cleaned.toLowerCase();
    if (lower === '::' || lower === '::1') return true;
    if (lower.startsWith('fc') || lower.startsWith('fd')) return true; // ULA
    if (lower.startsWith('fe80:') || lower.startsWith('fe8') || lower.startsWith('fe9') || lower.startsWith('fea') || lower.startsWith('feb')) {
      return true; // Link-local
    }
    return false;
  }

  return true;
};

/**
 * Validate URL safety and resolve DNS to ensure no SSRF into private/loopback/metadata IPs.
 */
const assertPublicSafeUrl = async (rawUrl) => {
  const platform = detectPlatform(rawUrl);
  if (platform === 'unknown') {
    throw new Error('Blocked URL: only valid public HTTP(S) URLs are allowed.');
  }

  const parsed = new URL(rawUrl);
  const records = await dns.lookup(parsed.hostname, { all: true });
  if (!records || records.length === 0) {
    throw new Error('Could not resolve target hostname.');
  }

  for (const record of records) {
    if (isPrivateIp(record.address)) {
      throw new Error('Blocked URL: resolves to a private or reserved IP address.');
    }
  }
};

/**
 * Parse a numeric price from raw scraped text (e.g. "₹1,499.00", "Rs. 2,999", "$199.99").
 */
const parsePriceText = (rawText) => {
  if (rawText === null || rawText === undefined) return null;
  const cleaned = String(rawText)
    .replace(/\u00a0/g, ' ')
    .replace(/[₹$€£¥,]/g, '')
    .replace(/\b(?:rs\.?|inr|usd|eur|gbp|aed|cad|aud|sgd)\b/gi, '')
    .trim();

  const match = cleaned.match(/(\d+(?:\.\d{1,2})?)/);
  if (!match) return null;

  const value = parseFloat(match[1]);
  return Number.isFinite(value) && value >= 0 ? value : null;
};

/**
 * Detect whether an HTTP response or HTML payload indicates an anti-bot or CAPTCHA block.
 */
const detectBotBlock = (status, html) => {
  if (status === 403 || status === 429 || status === 503) {
    return `Access blocked by platform (HTTP ${status})`;
  }
  if (typeof html !== 'string') return null;

  const lower = html.toLowerCase();
  const blockSignatures = [
    'validatecaptcha',
    'type the characters you see in this image',
    'enter the characters you see below',
    "sorry, we just need to make sure you're not a robot",
    'robot check',
    'are you a human',
    'recaptcha',
    'cf-browser-verification',
    '_cf_chl_opt',
    'challenge-platform',
    'enable javascript and cookies to continue',
    'px-captcha',
    'incapsula',
    '<title>access denied</title>',
  ];

  for (const sig of blockSignatures) {
    if (lower.includes(sig)) {
      return 'Blocked by platform anti-bot / CAPTCHA protection';
    }
  }
  return null;
};

const flattenJsonLdNodes = (node, out = []) => {
  if (!node) return out;
  if (Array.isArray(node)) {
    node.forEach((item) => flattenJsonLdNodes(item, out));
    return out;
  }
  if (typeof node === 'object') {
    out.push(node);
    if (Array.isArray(node['@graph'])) {
      flattenJsonLdNodes(node['@graph'], out);
    }
  }
  return out;
};

/**
 * Try extracting product name and price from embedded JSON-LD structured data (supports @graph & AggregateOffer).
 */
const extractJsonLdProduct = ($) => {
  const scripts = $('script[type="application/ld+json"]');
  for (let i = 0; i < scripts.length; i += 1) {
    try {
      const raw = $(scripts[i]).html();
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      const items = flattenJsonLdNodes(parsed);

      for (const item of items) {
        if (!item || typeof item !== 'object') continue;
        const type = Array.isArray(item['@type']) ? item['@type'].join(',') : item['@type'];
        if (type && String(type).toLowerCase().includes('product')) {
          const offers = Array.isArray(item.offers) ? item.offers[0] : item.offers;
          const nestedOffer = offers && Array.isArray(offers.offers) ? offers.offers[0] : offers;
          const rawPrice =
            nestedOffer?.price ??
            nestedOffer?.lowPrice ??
            offers?.price ??
            offers?.lowPrice ??
            nestedOffer?.priceSpecification?.price;
          const price = parsePriceText(rawPrice);
          const name = typeof item.name === 'string' ? item.name.trim() : '';
          if (price !== null) {
            return { name, price };
          }
        }
      }
    } catch {
      // Ignore malformed JSON-LD blocks
    }
  }
  return null;
};

/**
 * Try extracting product name and price from Next.js __NEXT_DATA__ payloads.
 */
const extractNextDataProduct = ($) => {
  const raw = $('#__NEXT_DATA__').html();
  if (!raw) return null;

  try {
    const parsed = JSON.parse(raw);
    const queue = [parsed];
    let visited = 0;

    while (queue.length > 0 && visited < 500) {
      const node = queue.shift();
      visited += 1;
      if (!node || typeof node !== 'object') continue;

      if (!Array.isArray(node)) {
        const rawPrice =
          node.discountedPrice ??
          node.sellingPrice ??
          node.offerPrice ??
          node.salePrice ??
          node.finalPrice ??
          node.specialPrice ??
          node.price;
        const price =
          typeof rawPrice === 'number' || typeof rawPrice === 'string'
            ? parsePriceText(rawPrice)
            : null;
        const candidateName = node.productName || node.title || node.name;
        if (price !== null && price > 0 && typeof candidateName === 'string' && candidateName.trim().length > 2) {
          return { name: candidateName.trim(), price };
        }
        for (const val of Object.values(node)) {
          if (val && typeof val === 'object') queue.push(val);
        }
      } else {
        for (const item of node) {
          if (item && typeof item === 'object') queue.push(item);
        }
      }
    }
  } catch {
    // Ignore malformed __NEXT_DATA__
  }

  return null;
};

/**
 * Try extracting product name and price from Myntra/embedded window.__myx or pdpData state.
 */
const extractEmbeddedPdpData = (html) => {
  if (typeof html !== 'string' || !html.includes('pdpData')) return null;

  try {
    const marker = 'window.__myx = ';
    const startIdx = html.indexOf(marker);
    if (startIdx !== -1) {
      const jsonStart = startIdx + marker.length;
      const scriptEnd = html.indexOf('</script>', jsonStart);
      if (scriptEnd !== -1) {
        const rawJson = html.slice(jsonStart, scriptEnd).trim().replace(/;$/, '');
        const parsed = JSON.parse(rawJson);
        const pdp = parsed?.pdpData;
        if (pdp) {
          const name = pdp.name || pdp.productName;
          const rawPrice = pdp.price?.discounted ?? pdp.price?.mrp ?? pdp.discountedPrice;
          const price = parsePriceText(rawPrice);
          if (price !== null && typeof name === 'string' && name.trim()) {
            return { name: name.trim(), price };
          }
        }
      }
    }
  } catch {
    // Ignore parse errors in embedded window.__myx
  }

  return null;
};

/**
 * Derive a readable fallback product name from a product URL slug when scraping is blocked.
 */
const extractFallbackNameFromUrl = (rawUrl, platformLabel) => {
  try {
    const parsed = new URL(rawUrl);
    const segments = parsed.pathname
      .split('/')
      .map((s) => s.trim())
      .filter((s) => s && !['dp', 'gp', 'product', 'p', 'buy', 'itm'].includes(s.toLowerCase()));

    const candidate = segments.find((s) => s.includes('-') && !/^[a-z0-9]{8,}$/i.test(s)) || segments[0];
    if (candidate) {
      const cleaned = decodeURIComponent(candidate)
        .replace(/[-_]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (cleaned.length >= 3) {
        return cleaned.replace(/\b\w/g, (c) => c.toUpperCase()).slice(0, 90);
      }
    }
  } catch {
    // Ignore URL parse errors
  }
  return `${platformLabel} Product`;
};

/**
 * Try extracting product metadata & price from OpenGraph, Schema.org itemprop, or Twitter meta tags.
 */
const extractMetaProduct = ($) => {
  const metaName =
    $('meta[property="og:title"]').attr('content')?.trim() ||
    $('meta[name="twitter:title"]').attr('content')?.trim() ||
    '';

  const priceMetaAttrs = [
    ['meta[property="product:price:amount"]', 'content'],
    ['meta[property="og:price:amount"]', 'content'],
    ['meta[itemprop="price"]', 'content'],
    ['meta[name="twitter:data1"]', 'content'],
    ['[itemprop="price"]', 'content'],
    ['[data-price]', 'data-price'],
  ];

  for (const [selector, attr] of priceMetaAttrs) {
    const raw = $(selector).first().attr(attr);
    const price = parsePriceText(raw);
    if (price !== null) {
      return { name: metaName, price };
    }
  }

  return { name: metaName, price: null };
};

/**
 * Fetch HTML through ScraperAPI when configured and direct request is blocked or lacks price markup.
 */
const fetchViaScraperApi = async (url, platformLabel, verifyDns = true, renderJs = false) => {
  if (verifyDns) {
    await assertPublicSafeUrl(url);
  }

  const params = {
    api_key: process.env.SCRAPER_API_KEY.trim(),
    url,
    country_code: 'in',
  };
  if (renderJs) {
    params.render = 'true';
  }

  const response = await axios.get('https://api.scraperapi.com/', {
    params,
    timeout: 45000,
    validateStatus: (status) => status < 600,
  });

  if (response.status >= 400) {
    throw new Error(`${platformLabel} via ScraperAPI returned HTTP ${response.status}`);
  }

  const blockReason = detectBotBlock(response.status, response.data);
  if (blockReason) {
    throw new Error(`${platformLabel} via ScraperAPI: ${blockReason}`);
  }

  return response.data;
};

/**
 * Fetch HTML safely with SSRF-checked redirects and HTTP status inspection.
 */
const fetchProductPage = async (url, platformLabel, verifyDns = true) => {
  let currentUrl = url;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    if (verifyDns) {
      await assertPublicSafeUrl(currentUrl);
    }

    const response = await axios.get(currentUrl, {
      headers: HEADERS,
      timeout: 15000,
      maxRedirects: 0,
      validateStatus: (status) => status < 600,
    });

    if (response.status >= 300 && response.status < 400 && response.headers?.location) {
      currentUrl = new URL(response.headers.location, currentUrl).toString();
      continue;
    }

    const blockReason = detectBotBlock(response.status, response.data);
    if (blockReason) {
      throw new Error(`${platformLabel}: ${blockReason}`);
    }

    if (response.status >= 400) {
      throw new Error(`${platformLabel} returned HTTP ${response.status}`);
    }

    return response.data;
  }

  throw new Error(`${platformLabel}: Too many redirects`);
};

/**
 * Run a platform HTML extractor on direct fetch first, falling back to ScraperAPI if blocked or missing price markup.
 */
const scrapeWithFallback = async (url, platformLabel, extractFromHtml, options = {}) => {
  const verifyDns = options.verifyDns !== false;

  try {
    const html = await fetchProductPage(url, platformLabel, verifyDns);
    return extractFromHtml(html);
  } catch (directErr) {
    if (!isScraperApiConfigured()) {
      throw directErr;
    }

    console.warn(`⚠️  Direct scrape failed (${directErr.message}); retrying via ScraperAPI...`);
    const renderJs = platformLabel !== 'Amazon' && platformLabel !== 'Flipkart';
    const fallbackHtml = await fetchViaScraperApi(url, platformLabel, verifyDns, renderJs);
    return extractFromHtml(fallbackHtml);
  }
};

/**
 * Extract first matching non-empty text across an ordered selector list.
 */
const firstText = ($, selectors) => {
  for (const selector of selectors) {
    const text = $(selector).first().text().trim();
    if (text) return text;
  }
  return '';
};

const extractPriceFromSelectors = ($, selectors) => {
  for (const selector of selectors) {
    const candidate = $(selector).first().text().trim();
    const parsed = parsePriceText(candidate);
    if (parsed !== null) {
      return parsed;
    }
  }
  return null;
};

/**
 * Scrape Amazon product name and price.
 */
const scrapeAmazon = async (url, options = {}) => {
  try {
    return await scrapeWithFallback(
      url,
      'Amazon',
      (html) => {
        const $ = cheerio.load(html);

        const name =
          firstText($, ['#productTitle', 'h1.a-size-large', '#title', 'h1']) ||
          'Amazon Product';

        const price = extractPriceFromSelectors($, [
          '#corePriceDisplay_desktop_feature_db .a-price .a-offscreen',
          '#corePriceDisplay_desktop_feature_db .priceToPay',
          '#corePrice_feature_div .a-price .a-offscreen',
          '.priceToPay .a-offscreen',
          '.priceToPay',
          '.a-price .a-offscreen',
          '#priceblock_ourprice',
          '#priceblock_dealprice',
          '#price_inside_buybox',
          '.a-price-whole',
        ]);

        if (price !== null) {
          return { name, price };
        }

        const jsonLd = extractJsonLdProduct($);
        if (jsonLd) {
          return { name: name !== 'Amazon Product' ? name : jsonLd.name || name, price: jsonLd.price };
        }

        const meta = extractMetaProduct($);
        if (meta.price !== null) {
          return { name: name !== 'Amazon Product' ? name : meta.name || name, price: meta.price };
        }

        throw new Error('Could not extract Amazon price. Page structure may have changed or item is unavailable.');
      },
      options
    );
  } catch (err) {
    console.error(`[Scraper] Amazon error for ${url}:`, err.message);
    throw new Error(`Amazon scrape failed: ${err.message}`);
  }
};

/**
 * Scrape Flipkart product name and price.
 */
const scrapeFlipkart = async (url, options = {}) => {
  try {
    return await scrapeWithFallback(
      url,
      'Flipkart',
      (html) => {
        const $ = cheerio.load(html);

        const name =
          firstText($, ['span.VU-ZEz', 'span.B_NuCI', 'h1._9E25nV', 'h1.yhB1nd', 'h1']) ||
          'Flipkart Product';

        const price = extractPriceFromSelectors($, [
          'div.Nx9bqj.CxhGGd',
          'div.Nx9bqj._4b5DiR',
          'div.Nx9bqj',
          'div._30jeq3._16Jk6d',
          'div._30jeq3',
          '._1vC4OE._3qQ9m1',
        ]);

        if (price !== null) {
          return { name, price };
        }

        const jsonLd = extractJsonLdProduct($);
        if (jsonLd) {
          return { name: name !== 'Flipkart Product' ? name : jsonLd.name || name, price: jsonLd.price };
        }

        const meta = extractMetaProduct($);
        if (meta.price !== null) {
          return { name: name !== 'Flipkart Product' ? name : meta.name || name, price: meta.price };
        }

        throw new Error('Could not extract Flipkart price. Page structure may have changed or item is unavailable.');
      },
      options
    );
  } catch (err) {
    console.error(`[Scraper] Flipkart error for ${url}:`, err.message);
    throw new Error(`Flipkart scrape failed: ${err.message}`);
  }
};

/**
 * Scrape any other public e-commerce product page via JSON-LD, OpenGraph/Schema meta tags, and common price selectors.
 */
const scrapeGeneric = async (url, platform, options = {}) => {
  const platformLabel = formatPlatformLabel(platform);

  try {
    return await scrapeWithFallback(
      url,
      platformLabel,
      (html) => {
        const $ = cheerio.load(html);

        const meta = extractMetaProduct($);
        const jsonLd = extractJsonLdProduct($);
        const nextData = extractNextDataProduct($);
        const embeddedPdp = extractEmbeddedPdpData(html);

        const domName = firstText($, [
          'h1.product_title',
          'h1.product-title',
          'h1[itemprop="name"]',
          'h1',
        ]);
        const pageTitle = $('title').first().text().trim().split('|')[0].trim();

        const name =
          domName ||
          jsonLd?.name ||
          embeddedPdp?.name ||
          nextData?.name ||
          meta.name ||
          pageTitle ||
          `${platformLabel} Product`;

        if (jsonLd && jsonLd.price !== null) {
          return { name, price: jsonLd.price };
        }

        if (embeddedPdp && embeddedPdp.price !== null) {
          return { name, price: embeddedPdp.price };
        }

        if (meta.price !== null) {
          return { name, price: meta.price };
        }

        if (nextData && nextData.price !== null) {
          return { name, price: nextData.price };
        }

        const price = extractPriceFromSelectors($, [
          '[itemprop="price"]',
          '.price .woocommerce-Price-amount',
          '.woocommerce-Price-amount',
          '.pdp-price strong',
          '.pdp-price',
          '.product-price',
          '.selling-price',
          '.offer-price',
          '.final-price',
          '.current-price',
          '.sale-price',
          '.price-value',
          '[data-testid*="price"]',
          '.price',
        ]);

        if (price !== null) {
          return { name, price };
        }

        throw new Error(`Could not extract price from ${platformLabel}. This site may render prices dynamically via JavaScript or use unsupported markup.`);
      },
      options
    );
  } catch (err) {
    console.error(`[Scraper] ${platformLabel} error for ${url}:`, err.message);
    throw new Error(`${platformLabel} scrape failed: ${err.message}`);
  }
};

/**
 * Main scraper dispatcher supporting Amazon, Flipkart, and any public e-commerce platform.
 */
const scrapePrice = async (url, options = {}) => {
  const platform = detectPlatform(url);
  if (platform === 'unknown') {
    throw new Error('Unsupported or unsafe URL. Please enter a valid public HTTP(S) product URL.');
  }
  if (platform === 'amazon') {
    return scrapeAmazon(url, options);
  }
  if (platform === 'flipkart') {
    return scrapeFlipkart(url, options);
  }
  return scrapeGeneric(url, platform, options);
};

module.exports = {
  scrapePrice,
  scrapeAmazon,
  scrapeFlipkart,
  scrapeGeneric,
  parsePriceText,
  detectBotBlock,
  isPrivateIp,
  assertPublicSafeUrl,
  extractFallbackNameFromUrl,
  isScraperApiConfigured,
};
