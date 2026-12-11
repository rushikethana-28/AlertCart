const crypto = require('node:crypto');

const COOKIE_NAME = 'alertcart_admin';
const USER_COOKIE_NAME = 'alertcart_user';
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const USER_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const FALLBACK_SECRET = crypto.randomBytes(32).toString('hex');

const getSessionSecret = () =>
  (process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim()) ||
  (process.env.ADMIN_API_KEY && process.env.ADMIN_API_KEY.trim()) ||
  FALLBACK_SECRET;

const isAdminLoginConfigured = () =>
  Boolean(process.env.ADMIN_EMAIL && process.env.ADMIN_EMAIL.trim()) &&
  Boolean(process.env.ADMIN_PASSWORD && process.env.ADMIN_PASSWORD.trim());

const timingSafeEqualString = (a, b) => {
  const hashA = crypto.createHash('sha256').update(String(a ?? '')).digest();
  const hashB = crypto.createHash('sha256').update(String(b ?? '')).digest();
  return crypto.timingSafeEqual(hashA, hashB);
};

const verifyAdminCredentials = (email, password) => {
  if (!isAdminLoginConfigured()) return false;
  const expectedEmail = process.env.ADMIN_EMAIL.trim().toLowerCase();
  const expectedPass = process.env.ADMIN_PASSWORD.trim();
  const providedEmail = String(email ?? '').trim().toLowerCase();
  const providedPass = String(password ?? '');

  const emailOk = timingSafeEqualString(providedEmail, expectedEmail);
  const passOk = timingSafeEqualString(providedPass, expectedPass);
  return emailOk && passOk;
};

const signToken = (payloadObj) => {
  const payload = Buffer.from(JSON.stringify(payloadObj), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
};

const verifyToken = (token) => {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;

  const [payload, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(payload)
    .digest('base64url');

  const bufSig = Buffer.from(sig);
  const bufExpected = Buffer.from(expectedSig);
  if (bufSig.length !== bufExpected.length || !crypto.timingSafeEqual(bufSig, bufExpected)) {
    return null;
  }

  try {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!decoded || typeof decoded.exp !== 'number' || Date.now() > decoded.exp) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
};

const parseCookies = (cookieHeader) => {
  const cookies = {};
  if (!cookieHeader || typeof cookieHeader !== 'string') return cookies;
  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) continue;
    const key = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    if (key) {
      cookies[key] = decodeURIComponent(val);
    }
  }
  return cookies;
};

const getAdminSession = (req) => {
  const cookies = parseCookies(req.headers?.cookie);
  const token = cookies[COOKIE_NAME];
  const decoded = verifyToken(token);
  return decoded && decoded.role === 'admin' ? decoded : null;
};

const createAdminSessionToken = (email) =>
  signToken({
    email: String(email).trim().toLowerCase(),
    role: 'admin',
    exp: Date.now() + SESSION_TTL_MS,
  });

const getUserSession = (req) => {
  const cookies = parseCookies(req.headers?.cookie);
  const token = cookies[USER_COOKIE_NAME];
  const decoded = verifyToken(token);
  return decoded && decoded.role === 'user' && decoded.userId ? decoded : null;
};

const createUserSessionToken = (user) =>
  signToken({
    userId: String(user._id),
    email: String(user.email).trim().toLowerCase(),
    name: String(user.name).trim(),
    role: 'user',
    exp: Date.now() + USER_SESSION_TTL_MS,
  });

const isAdminEmailMatch = (email) => {
  if (!email || !process.env.ADMIN_EMAIL || !process.env.ADMIN_EMAIL.trim()) {
    return false;
  }
  return String(email).trim().toLowerCase() === process.env.ADMIN_EMAIL.trim().toLowerCase();
};

module.exports = {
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
  timingSafeEqualString,
};
