const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const dns = require('node:dns');
const axios = require('axios');
const mongoose = require('mongoose');

const Product = require('../models/Product');
const {
  scrapePrice,
  parsePriceText,
  detectBotBlock,
  isPrivateIp,
  assertPublicSafeUrl,
  extractFallbackNameFromUrl,
} = require('../services/scraper');
const {
  isEmailConfigured,
  sendPriceDropEmail,
  escapeHtml,
} = require('../services/emailService');
const {
  appendPriceHistory,
  evaluatePriceDrop,
} = require('../services/priceChecker');
const { app } = require('../server');

test('detectPlatform identifies any public store slug and blocks SSRF-unsafe URLs', () => {
  assert.equal(Product.detectPlatform('https://www.amazon.in/dp/B09G9BL5CP'), 'amazon');
  assert.equal(Product.detectPlatform('https://amzn.in/d/abc123'), 'amazon');
  assert.equal(Product.detectPlatform('https://www.flipkart.com/apple-iphone/p/itm123'), 'flipkart');
  assert.equal(Product.detectPlatform('https://dl.flipkart.com/s/xyz'), 'flipkart');
  assert.equal(Product.detectPlatform('https://www.myntra.com/shoes/nike/123/buy'), 'myntra');
  assert.equal(Product.detectPlatform('https://www.meesho.com/men-casual-shirt/p/61x5x8'), 'meesho');
  assert.equal(Product.detectPlatform('https://www.nykaa.com/foundation/p/31074'), 'nykaa');
  assert.equal(Product.detectPlatform('https://www.croma.com/apple-macbook/p/123'), 'croma');
  assert.equal(Product.detectPlatform('https://www.ebay.co.uk/itm/123456'), 'ebay');
  assert.equal(Product.detectPlatform('https://user:pass@www.amazon.in/dp/123'), 'unknown');
  assert.equal(Product.detectPlatform('https://www.amazon.in:8080/dp/123'), 'unknown');
  assert.equal(Product.detectPlatform('http://127.0.0.1/dp/123'), 'unknown');
  assert.equal(Product.detectPlatform('http://localhost:3000/dp/123'), 'unknown');
  assert.equal(Product.detectPlatform('http://intranet.local/product'), 'unknown');
  assert.equal(Product.detectPlatform('javascript:alert(1)'), 'unknown');
  assert.equal(Product.detectPlatform('not-a-url'), 'unknown');
});

test('Product Mongoose schema enforces validation and platform detection', () => {
  const valid = new Product({
    name: 'Test Headphones',
    productURL: 'https://www.amazon.in/dp/B09G9BL5CP',
    targetPrice: 1499,
    userEmail: 'User@Example.com',
  });
  const err = valid.validateSync();
  assert.equal(err, undefined);
  assert.equal(valid.userEmail, 'user@example.com');

  const invalid = new Product({
    name: '',
    productURL: 'https://www.amazon.in/dp/B09G9BL5CP',
    targetPrice: -5,
    userEmail: '',
  });
  const invalidErr = invalid.validateSync();
  assert.ok(invalidErr.errors.name);
  assert.ok(invalidErr.errors.targetPrice);
  assert.ok(invalidErr.errors.userEmail);
});

test('isPrivateIp and assertPublicSafeUrl block private, loopback, and metadata IPs', async (t) => {
  assert.equal(isPrivateIp('127.0.0.1'), true);
  assert.equal(isPrivateIp('10.0.0.5'), true);
  assert.equal(isPrivateIp('172.16.0.1'), true);
  assert.equal(isPrivateIp('192.168.1.1'), true);
  assert.equal(isPrivateIp('169.254.169.254'), true);
  assert.equal(isPrivateIp('::1'), true);
  assert.equal(isPrivateIp('fe80::1'), true);
  assert.equal(isPrivateIp('52.95.116.115'), false);

  const originalLookup = dns.promises.lookup;
  t.after(() => {
    dns.promises.lookup = originalLookup;
  });

  dns.promises.lookup = async () => [{ address: '169.254.169.254', family: 4 }];
  await assert.rejects(
    () => assertPublicSafeUrl('https://www.amazon.in/dp/B09G9BL5CP'),
    /private or reserved IP/i
  );

  dns.promises.lookup = async () => [{ address: '52.95.116.115', family: 4 }];
  await assertPublicSafeUrl('https://www.amazon.in/dp/B09G9BL5CP');
});

test('parsePriceText parses currency formats and ignores invalid text', () => {
  assert.equal(parsePriceText('₹1,499.00'), 1499);
  assert.equal(parsePriceText('Rs. 24,990'), 24990);
  assert.equal(parsePriceText('INR 899.50'), 899.5);
  assert.equal(parsePriceText('Unavailable'), null);
  assert.equal(parsePriceText(''), null);
});

test('detectBotBlock catches HTTP 403/429/503 and CAPTCHA pages', () => {
  assert.match(detectBotBlock(503, ''), /HTTP 503/);
  assert.match(detectBotBlock(403, ''), /HTTP 403/);
  assert.match(detectBotBlock(429, ''), /HTTP 429/);
  assert.match(
    detectBotBlock(200, '<html><body>Type the characters you see in this image</body></html>'),
    /CAPTCHA/i
  );
  assert.equal(detectBotBlock(200, '<html><body><span id="productTitle">Phone</span></body></html>'), null);
});

test('scrapePrice extracts Amazon and Flipkart HTML, blocks SSRF redirects, and handles bot blocks', async (t) => {
  const originalGet = axios.get;
  t.after(() => {
    axios.get = originalGet;
  });

  axios.get = async () => ({
    status: 200,
    headers: {},
    data: `
      <html>
        <body>
          <span id="productTitle">  Test Wireless Headphones  </span>
          <span class="a-price"><span class="a-offscreen">₹2,499.00</span></span>
        </body>
      </html>
    `,
  });

  const amazonRes = await scrapePrice('https://www.amazon.in/dp/B000000000', { verifyDns: false });
  assert.equal(amazonRes.name, 'Test Wireless Headphones');
  assert.equal(amazonRes.price, 2499);

  axios.get = async () => ({
    status: 200,
    headers: {},
    data: `
      <html>
        <body>
          <span class="VU-ZEz">Test Mechanical Keyboard</span>
          <div class="Nx9bqj CxhGGd">₹3,199</div>
        </body>
      </html>
    `,
  });

  const flipkartRes = await scrapePrice('https://www.flipkart.com/test-keyboard/p/itm1', { verifyDns: false });
  assert.equal(flipkartRes.name, 'Test Mechanical Keyboard');
  assert.equal(flipkartRes.price, 3199);

  axios.get = async () => ({
    status: 200,
    headers: {},
    data: `
      <html>
        <head>
          <script type="application/ld+json">
            {"@context":"https://schema.org","@graph":[{"@type":"Product","name":"Nike Air Max","offers":{"@type":"AggregateOffer","lowPrice":"6499"}}]}
          </script>
        </head>
        <body><h1>Nike Air Max</h1></body>
      </html>
    `,
  });

  const genericJsonLd = await scrapePrice('https://www.myntra.com/shoes/nike/123/buy', { verifyDns: false });
  assert.equal(genericJsonLd.name, 'Nike Air Max');
  assert.equal(genericJsonLd.price, 6499);

  axios.get = async () => ({
    status: 200,
    headers: {},
    data: `
      <html>
        <head>
          <meta property="og:title" content="Croma 4K Smart TV" />
          <meta property="product:price:amount" content="34990" />
        </head>
        <body></body>
      </html>
    `,
  });

  const genericMeta = await scrapePrice('https://www.croma.com/tv/p/123', { verifyDns: false });
  assert.equal(genericMeta.name, 'Croma 4K Smart TV');
  assert.equal(genericMeta.price, 34990);

  axios.get = async () => ({
    status: 200,
    headers: {},
    data: `
      <html>
        <head>
          <script id="__NEXT_DATA__" type="application/json">
            {"props":{"pageProps":{"product":{"productName":"Meesho Cotton Kurti","discountedPrice":449}}}}
          </script>
        </head>
        <body></body>
      </html>
    `,
  });

  const nextDataRes = await scrapePrice('https://www.meesho.com/kurti/p/123', { verifyDns: false });
  assert.equal(nextDataRes.name, 'Meesho Cotton Kurti');
  assert.equal(nextDataRes.price, 449);

  axios.get = async () => ({
    status: 200,
    headers: {},
    data: `<html><body><script>window.__myx = {"pdpData":{"name":"Myntra Embedded Shirt","price":{"discounted":799}}};</script></body></html>`,
  });

  const myxRes = await scrapePrice('https://www.myntra.com/shirts/roadster/123/buy', { verifyDns: false });
  assert.equal(myxRes.name, 'Myntra Embedded Shirt');
  assert.equal(myxRes.price, 799);

  assert.equal(
    extractFallbackNameFromUrl('https://www.myntra.com/tshirts/roadster/roadster-men-navy-blue-tshirt/2275365/buy', 'Myntra'),
    'Roadster Men Navy Blue Tshirt'
  );

  // Redirect to internal metadata IP must be blocked
  axios.get = async () => ({
    status: 302,
    headers: { location: 'http://169.254.169.254/latest/meta-data/' },
    data: '',
  });
  await assert.rejects(
    () => scrapePrice('https://www.amazon.in/dp/B000000000', { verifyDns: true }),
    /Blocked URL/i
  );

  axios.get = async () => ({
    status: 503,
    headers: {},
    data: '<html><body>Robot Check</body></html>',
  });
  await assert.rejects(
    () => scrapePrice('https://www.amazon.in/dp/B000000000', { verifyDns: false }),
    /HTTP 503/
  );
});

test('emailService escapes HTML, skips gracefully when unconfigured, and supports Resend HTTPS API', async (t) => {
  const prevUser = process.env.EMAIL_USER;
  const prevPass = process.env.EMAIL_PASS;
  const prevResend = process.env.RESEND_API_KEY;
  const originalPost = axios.post;
  t.after(() => {
    process.env.EMAIL_USER = prevUser;
    process.env.EMAIL_PASS = prevPass;
    process.env.RESEND_API_KEY = prevResend;
    axios.post = originalPost;
  });

  assert.equal(escapeHtml('<script>alert("x")</script>'), '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;');

  process.env.EMAIL_USER = 'your_email@gmail.com';
  process.env.EMAIL_PASS = 'your_app_password';
  delete process.env.RESEND_API_KEY;

  assert.equal(isEmailConfigured(), false);
  const skipped = await sendPriceDropEmail({
    name: 'Test Item',
    productURL: 'https://www.amazon.in/dp/B000',
    targetPrice: 2000,
    currentPrice: 1500,
    userEmail: 'user@example.com',
    platform: 'amazon',
  });
  assert.equal(skipped, false);

  // Resend HTTPS provider
  process.env.RESEND_API_KEY = 're_test_token_12345';
  let capturedUrl = '';
  let capturedBody = null;
  axios.post = async (url, body) => {
    capturedUrl = url;
    capturedBody = body;
    return { data: { id: 'email_123' } };
  };

  assert.equal(isEmailConfigured(), true);
  const sent = await sendPriceDropEmail({
    name: '<b>Headphones</b>',
    productURL: 'https://www.amazon.in/dp/B000',
    targetPrice: 2000,
    currentPrice: 1500,
    userEmail: 'user@example.com',
    platform: 'amazon',
  });
  assert.equal(sent, true);
  assert.equal(capturedUrl, 'https://api.resend.com/emails');
  assert.match(capturedBody.html, /&lt;b&gt;Headphones&lt;\/b&gt;/);
  assert.match(capturedBody.html, /You save ₹500\.00/);
});

test('appendPriceHistory caps entries and evaluatePriceDrop prevents duplicate notifications', async (t) => {
  const prevResend = process.env.RESEND_API_KEY;
  const originalPost = axios.post;
  let sendCount = 0;

  t.after(() => {
    process.env.RESEND_API_KEY = prevResend;
    axios.post = originalPost;
  });

  process.env.RESEND_API_KEY = 're_test_token_12345';
  axios.post = async () => {
    sendCount += 1;
    return { data: { id: `msg_${sendCount}` } };
  };

  const product = {
    name: 'Test Product',
    productURL: 'https://www.amazon.in/dp/B000',
    targetPrice: 1000,
    currentPrice: 900,
    userEmail: 'user@example.com',
    platform: 'amazon',
    notified: false,
    priceHistory: [],
  };

  for (let i = 0; i < 105; i += 1) {
    appendPriceHistory(product, 1000 + i, new Date());
  }
  assert.equal(product.priceHistory.length, 100);
  assert.equal(product.priceHistory[0].price, 1005);

  // First drop -> sends 1 email and marks notified
  const firstDrop = await evaluatePriceDrop(product);
  assert.equal(firstDrop.emailSent, true);
  assert.equal(product.notified, true);
  assert.equal(sendCount, 1);

  // Still below target -> deduplicated (no second email)
  product.currentPrice = 850;
  const dupDrop = await evaluatePriceDrop(product);
  assert.equal(dupDrop.emailSent, false);
  assert.equal(product.notified, true);
  assert.equal(sendCount, 1);

  // Rises above target -> resets notified
  product.currentPrice = 1200;
  const rise = await evaluatePriceDrop(product);
  assert.equal(rise.emailSent, false);
  assert.equal(product.notified, false);

  // Drops again -> sends second alert
  product.currentPrice = 950;
  const secondDrop = await evaluatePriceDrop(product);
  assert.equal(secondDrop.emailSent, true);
  assert.equal(product.notified, true);
  assert.equal(sendCount, 2);
});

test('Express HTTP API validates payloads, serves dashboard, protects admin endpoint, and handles errors', async (t) => {
  process.env.NODE_ENV = 'test';
  const prevAdminKey = process.env.ADMIN_API_KEY;
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  t.after(async () => {
    process.env.ADMIN_API_KEY = prevAdminKey;
    await new Promise((resolve) => server.close(resolve));
  });

  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  const homeRes = await fetch(`${baseUrl}/`);
  assert.equal(homeRes.status, 200);
  const homeHtml = await homeRes.text();
  assert.match(homeHtml, /AlertCart/);
  assert.match(homeHtml, /Product Price Dashboard/);
  assert.match(homeHtml, /Total Products/);
  assert.match(homeHtml, /Active Alerts/);
  assert.match(homeHtml, /Price Drops/);
  assert.match(homeHtml, /view-settings/);

  const healthNoDb = await fetch(`${baseUrl}/health`);
  const healthNoDbBody = await healthNoDb.json();
  assert.equal(typeof healthNoDbBody.emailConfigured, 'boolean');
  assert.equal(typeof healthNoDbBody.cronEnabled, 'boolean');

  const api404 = await fetch(`${baseUrl}/api/missing`);
  assert.equal(api404.status, 404);
  assert.equal((await api404.json()).success, false);

  const badJsonRes = await fetch(`${baseUrl}/api/products`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{bad-json',
  });
  assert.equal(badJsonRes.status, 400);

  const badIdRes = await fetch(`${baseUrl}/api/products/invalid-id`);
  assert.equal(badIdRes.status, 400);

  const badUrlRes = await fetch(`${baseUrl}/api/products`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      productURL: 'http://127.0.0.1:3000/secret',
      targetPrice: 1000,
      userEmail: 'test@example.com',
    }),
  });
  assert.equal(badUrlRes.status, 400);

  const badPriceRes = await fetch(`${baseUrl}/api/products`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      productURL: 'https://www.amazon.in/dp/B000000000',
      targetPrice: -10,
      userEmail: 'invalid-email',
    }),
  });
  assert.equal(badPriceRes.status, 400);

  // Admin endpoint fails closed without ADMIN_API_KEY or ADMIN_EMAIL/ADMIN_PASSWORD
  const prevAdminEmail = process.env.ADMIN_EMAIL;
  const prevAdminPass = process.env.ADMIN_PASSWORD;
  const prevSessionSecret = process.env.SESSION_SECRET;
  t.after(() => {
    process.env.ADMIN_EMAIL = prevAdminEmail;
    process.env.ADMIN_PASSWORD = prevAdminPass;
    process.env.SESSION_SECRET = prevSessionSecret;
  });

  delete process.env.ADMIN_API_KEY;
  delete process.env.ADMIN_EMAIL;
  delete process.env.ADMIN_PASSWORD;
  assert.equal((await fetch(`${baseUrl}/api/products/check-all`, { method: 'POST' })).status, 403);
  const unconfiguredAuth = await (await fetch(`${baseUrl}/api/auth/status`)).json();
  assert.equal(unconfiguredAuth.configured, false);
  assert.equal(unconfiguredAuth.authenticated, false);

  // Admin login flow with signed HttpOnly cookie
  process.env.ADMIN_EMAIL = 'admin@alertcart.com';
  process.env.ADMIN_PASSWORD = 'strong-test-password';
  process.env.SESSION_SECRET = 'test-session-secret-123';

  const badLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'admin@alertcart.com', password: 'wrong' }),
  });
  assert.equal(badLoginRes.status, 401);

  const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'admin@alertcart.com', password: 'strong-test-password' }),
  });
  assert.equal(loginRes.status, 200);
  const setCookie = loginRes.headers.get('set-cookie') || '';
  assert.match(setCookie, /alertcart_admin=/);
  assert.match(setCookie, /HttpOnly/i);

  const cookiePair = setCookie.split(';')[0];
  const authStatusRes = await (
    await fetch(`${baseUrl}/api/auth/status`, { headers: { cookie: cookiePair } })
  ).json();
  assert.equal(authStatusRes.configured, true);
  assert.equal(authStatusRes.authenticated, true);
  assert.equal(authStatusRes.adminEmail, 'admin@alertcart.com');

  const checkAllWithCookie = await fetch(`${baseUrl}/api/products/check-all`, {
    method: 'POST',
    headers: { cookie: cookiePair },
  });
  assert.equal(checkAllWithCookie.status, 200);

  const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, { method: 'POST' });
  assert.equal(logoutRes.status, 200);

  // Fallback ADMIN_API_KEY still works for programmatic cron callers
  process.env.ADMIN_API_KEY = 'super-secret-admin-key';
  assert.equal((await fetch(`${baseUrl}/api/products/check-all`, { method: 'POST' })).status, 401);
});

const testMongoUri = process.env.TEST_MONGO_URI;
test(
  'MongoDB integration: CRUD, priceHistory, drop alert, and notified preservation',
  { skip: !testMongoUri },
  async (t) => {
    process.env.NODE_ENV = 'test';
    const prevResend = process.env.RESEND_API_KEY;
    const prevAdminKey = process.env.ADMIN_API_KEY;
    const originalGet = axios.get;
    const originalPost = axios.post;
    const originalLookup = dns.promises.lookup;

    await mongoose.connect(testMongoUri);
    await Product.deleteMany({});

    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

    t.after(async () => {
      process.env.RESEND_API_KEY = prevResend;
      process.env.ADMIN_API_KEY = prevAdminKey;
      axios.get = originalGet;
      axios.post = originalPost;
      dns.promises.lookup = originalLookup;
      await Product.deleteMany({});
      await new Promise((resolve) => server.close(resolve));
      await mongoose.connection.close();
    });

    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}`;

    // Health should report 200 OK + connected
    const healthRes = await fetch(`${baseUrl}/health`);
    assert.equal(healthRes.status, 200);
    const healthBody = await healthRes.json();
    assert.equal(healthBody.status, 'OK');
    assert.equal(healthBody.database, 'connected');

    dns.promises.lookup = async () => [{ address: '52.95.116.115', family: 4 }];
    axios.get = async () => ({
      status: 200,
      headers: {},
      data: `<html><body><span id="productTitle">Smart Watch</span><span class="a-price"><span class="a-offscreen">₹1,800</span></span></body></html>`,
    });

    let emailCalls = 0;
    process.env.RESEND_API_KEY = 're_test_key';
    axios.post = async () => {
      emailCalls += 1;
      return { data: { id: 'resend_1' } };
    };

    const createRes = await fetch(`${baseUrl}/api/products`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        productURL: 'https://www.amazon.in/dp/B000000000',
        targetPrice: 1500,
        userEmail: 'buyer@example.com',
      }),
    });
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()).data;
    assert.equal(created.name, 'Smart Watch');
    assert.equal(created.currentPrice, 1800);
    assert.equal(created.priceHistory.length, 1);
    assert.equal(created.notified, false);
    assert.equal(emailCalls, 0);

    const listBody = await (await fetch(`${baseUrl}/api/products`)).json();
    assert.equal(listBody.count, 1);
    const singleRes = await fetch(`${baseUrl}/api/products/${created._id}`);
    assert.equal(singleRes.status, 200);

    axios.get = async () => ({
      status: 200,
      headers: {},
      data: `<html><body><span id="productTitle">Smart Watch</span><span class="a-price"><span class="a-offscreen">₹1,299</span></span></body></html>`,
    });

    const checkRes = await fetch(`${baseUrl}/api/products/${created._id}/check`, { method: 'POST' });
    assert.equal(checkRes.status, 200);
    const checked = (await checkRes.json()).data;
    assert.equal(checked.currentPrice, 1299);
    assert.equal(checked.priceHistory.length, 2);
    assert.equal(checked.notified, true);
    assert.equal(emailCalls, 1);

    // Updating with identical values preserves notified=true
    const sameUpdateRes = await fetch(`${baseUrl}/api/products/${created._id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ targetPrice: 1500, userEmail: 'buyer@example.com' }),
    });
    assert.equal(sameUpdateRes.status, 200);
    assert.equal((await sameUpdateRes.json()).data.notified, true);

    // Updating targetPrice resets notified=false
    const newUpdateRes = await fetch(`${baseUrl}/api/products/${created._id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ targetPrice: 1200 }),
    });
    assert.equal(newUpdateRes.status, 200);
    const updatedProduct = (await newUpdateRes.json()).data;
    assert.equal(updatedProduct.targetPrice, 1200);
    assert.equal(updatedProduct.notified, false);

    process.env.ADMIN_API_KEY = 'super-secret-admin-key';
    const adminOk = await fetch(`${baseUrl}/api/products/check-all`, {
      method: 'POST',
      headers: { 'x-admin-key': 'super-secret-admin-key' },
    });
    assert.equal(adminOk.status, 200);

    const delRes = await fetch(`${baseUrl}/api/products/${created._id}`, { method: 'DELETE' });
    assert.equal(delRes.status, 200);
    const afterDel = await (await fetch(`${baseUrl}/api/products`)).json();
    assert.equal(afterDel.count, 0);
  }
);
