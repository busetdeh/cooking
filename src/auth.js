const crypto = require('node:crypto');

const COOKIE_NAME = 'recipes_session';
const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 days

let fallbackSecret = null;

function getSessionSecret() {
  if (process.env.SESSION_SECRET) {
    return process.env.SESSION_SECRET;
  }
  if (!fallbackSecret) {
    const seed = process.env.ADMIN_PASSWORD || crypto.randomBytes(32).toString('hex');
    fallbackSecret = crypto.createHash('sha256').update(`recipes-session:${seed}`).digest('hex');
  }
  return fallbackSecret;
}

function sha256Buffer(value) {
  return crypto.createHash('sha256').update(String(value || ''), 'utf8').digest();
}

function safeEqual(a, b) {
  return crypto.timingSafeEqual(sha256Buffer(a), sha256Buffer(b));
}

function isAuthConfigured() {
  return Boolean(process.env.ADMIN_PASSWORD);
}

function verifyCredentials(username, password) {
  if (!isAuthConfigured()) return false;
  const expectedUser = process.env.ADMIN_USERNAME || 'admin';
  const expectedPass = process.env.ADMIN_PASSWORD || '';
  return safeEqual(String(username || '').trim(), expectedUser) && safeEqual(String(password || ''), expectedPass);
}

function sign(data) {
  return crypto.createHmac('sha256', getSessionSecret()).update(data).digest('base64url');
}

function createSessionToken(username) {
  const payload = Buffer.from(
    JSON.stringify({
      u: String(username),
      exp: Date.now() + SESSION_TTL_SECONDS * 1000,
    }),
    'utf8'
  ).toString('base64url');
  const signature = sign(payload);
  return `${payload}.${signature}`;
}

function verifySessionToken(token) {
  if (!token || typeof token !== 'string') return null;
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0) return null;

  const payload = token.slice(0, dotIdx);
  const sig = token.slice(dotIdx + 1);
  const expectedSig = sign(payload);

  const sigBuf = Buffer.from(sig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!parsed || !parsed.u || typeof parsed.exp !== 'number' || parsed.exp <= Date.now()) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function parseCookies(cookieHeader) {
  const result = {};
  if (!cookieHeader) return result;
  const parts = String(cookieHeader).split(';');
  for (const part of parts) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    try {
      result[key] = decodeURIComponent(val);
    } catch {
      result[key] = val;
    }
  }
  return result;
}

function getAuthenticatedUser(req) {
  if (!isAuthConfigured()) return 'local';
  const cookies = parseCookies(req.headers.cookie);
  const session = verifySessionToken(cookies[COOKIE_NAME]);
  return session ? session.u : null;
}

function setSessionCookie(req, res, token) {
  const isHttps = req.secure || req.get('x-forwarded-proto') === 'https';
  const attrs = [
    `${COOKIE_NAME}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'Path=/',
    'SameSite=Lax',
    `Max-Age=${SESSION_TTL_SECONDS}`,
  ];
  if (isHttps) attrs.push('Secure');
  res.setHeader('Set-Cookie', attrs.join('; '));
}

function clearSessionCookie(res) {
  res.setHeader('Set-Cookie', `${COOKIE_NAME}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`);
}

function getSafeNextUrl(nextVal, fallback = '/admin') {
  if (typeof nextVal !== 'string') return fallback;
  const trimmed = nextVal.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) {
    return fallback;
  }
  return trimmed;
}

module.exports = {
  isAuthConfigured,
  verifyCredentials,
  createSessionToken,
  getAuthenticatedUser,
  setSessionCookie,
  clearSessionCookie,
  getSafeNextUrl,
};
