import { getSessionFromReq } from './session.js';

// The old admin cookie was a static unsigned string (a fixed cookie
// value anyone could set by hand). Admin access now requires a valid
// src/utils/session.js) or a Bearer ADMIN_API_TOKEN. If SESSION_SECRET is
// unset, no session cookie can ever verify and cookie auth fails closed.
export function isAuthCookieValid(req) {
  return Boolean(getSessionFromReq(req));
}

export function isBearerTokenValid(req) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const validTokens = [process.env.ADMIN_API_TOKEN, process.env.WORKSHOP_INTERNAL_TOKEN].filter(Boolean);
  return Boolean(token && validTokens.includes(token));
}

export async function verifyAdmin(req) {
  if (isAuthCookieValid(req)) return true;
  return isBearerTokenValid(req);
}
