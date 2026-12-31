import crypto from 'node:crypto';

const COOKIE_NAME = 'spirebound_session';
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30; // 30 days

export const USER_COLORS = [
  '#a855f7', // violet
  '#f59e0b', // amber (lantern)
  '#10b981', // emerald (plague)
  '#38bdf8', // sky
  '#f43f5e', // crimson
  '#ec4899', // pink
  '#14b8a6', // teal
  '#eab308'  // gold
];

function getAccessPassword() {
  return process.env.ACCESS_PASSWORD || 'pathofexile2';
}

function getSessionSecret() {
  return process.env.SESSION_SECRET || `spirebound_hmac_${getAccessPassword()}_v2`;
}

export function verifyPassword(input) {
  if (typeof input !== 'string') return false;
  const expectedHash = crypto.createHash('sha256').update(getAccessPassword()).digest();
  const actualHash = crypto.createHash('sha256').update(input).digest();
  return crypto.timingSafeEqual(expectedHash, actualHash);
}

function signPayload(payloadB64) {
  return crypto
    .createHmac('sha256', getSessionSecret())
    .update(payloadB64)
    .digest('base64url');
}

export function createSessionToken({ uid, name, color }) {
  const now = Math.floor(Date.now() / 1000);
  const payload = {
    uid: uid || `u_${crypto.randomBytes(6).toString('hex')}`,
    name: sanitizeName(name),
    color: USER_COLORS.includes(color) ? color : USER_COLORS[0],
    iat: now,
    exp: now + SESSION_TTL_SECONDS
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = signPayload(payloadB64);
  return { token: `${payloadB64}.${sig}`, session: payload };
}

export function sanitizeName(raw) {
  if (typeof raw !== 'string') return 'Путник';
  const cleaned = raw.trim().replace(/[\r\n\t<>]/g, '').slice(0, 28);
  return cleaned || 'Путник';
}

export function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader || typeof cookieHeader !== 'string') return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) out[key] = decodeURIComponent(val);
  }
  return out;
}

export function getSessionFromRequest(req) {
  const cookies = parseCookies(req.headers?.cookie || '');
  const token = cookies[COOKIE_NAME];
  if (!token || typeof token !== 'string') return null;

  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sig] = parts;
  const expectedSig = signPayload(payloadB64);

  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }

  try {
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    if (!payload || typeof payload.exp !== 'number') return null;
    if (payload.exp < Math.floor(Date.now() / 1000)) return null;
    return {
      uid: payload.uid,
      name: sanitizeName(payload.name),
      color: USER_COLORS.includes(payload.color) ? payload.color : USER_COLORS[0]
    };
  } catch {
    return null;
  }
}

export function setSessionCookie(req, res, token) {
  const isHttps =
    req.headers?.['x-forwarded-proto'] === 'https' || process.env.VERCEL === '1';
  const parts = [
    `${COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${SESSION_TTL_SECONDS}`
  ];
  if (isHttps) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(req, res) {
  const isHttps =
    req.headers?.['x-forwarded-proto'] === 'https' || process.env.VERCEL === '1';
  const parts = [
    `${COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0'
  ];
  if (isHttps) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function sendJson(res, status, data) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.end(JSON.stringify(data));
}

export async function readJsonBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') {
    try {
      return JSON.parse(req.body);
    } catch {
      return {};
    }
  }
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

export function requireAuth(req, res) {
  const session = getSessionFromRequest(req);
  if (!session) {
    sendJson(res, 401, { error: 'Требуется код доступа' });
    return null;
  }
  return session;
}
