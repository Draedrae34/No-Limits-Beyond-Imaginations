import crypto from "crypto";

// Signed workshop session cookie.
// Security rules (workshop-safety fix):
// - The HMAC secret comes ONLY from the SESSION_SECRET environment
//   variable. There is NO fallback value: if it is unset, no session can
//   be created or verified and login fails closed (see api/auth.js and
//   src/utils/auth.js). Never put a real secret in the repo.
// - Tokens expire 24h after issue (matching the old cookie Max-Age).
// - Signatures are compared with timingSafeEqual.
// - The Secure flag is only set in production: the workshop must also run
//   locally over plain http (local Ollama brain), where a Secure cookie
//   would never be stored.
const COOKIE_NAME = "workshop_session";
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;

export function isSessionConfigured() {
  return Boolean(process.env.SESSION_SECRET);
}

function getSessionSecret() {
  // No fallback. Callers must check isSessionConfigured() first.
  return process.env.SESSION_SECRET || null;
}

export function createSessionToken(email) {
  const secret = getSessionSecret();
  if (!secret) return null;
  const payload = JSON.stringify({ email, ts: Date.now(), exp: Date.now() + SESSION_TTL_MS });
  const base = Buffer.from(payload).toString("base64url");
  const sig = crypto.createHmac("sha256", secret).update(base).digest("base64url");
  return `${base}.${sig}`;
}

export function verifySessionToken(token) {
  const secret = getSessionSecret();
  if (!secret || !token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [base, sig] = parts;
  let sigBuf;
  let expectedBuf;
  try {
    sigBuf = Buffer.from(sig, "base64url");
    expectedBuf = crypto.createHmac("sha256", secret).update(base).digest();
  } catch {
    return null;
  }
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) return null;
  let payload;
  try {
    payload = JSON.parse(Buffer.from(base, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (!payload || typeof payload.email !== "string" || typeof payload.exp !== "number") return null;
  if (Date.now() > payload.exp) return null;
  return payload;
}

export function getSessionFromReq(req) {
  const cookie = req.headers.cookie || "";
  const match = cookie.match(new RegExp(`${COOKIE_NAME}=([^;]+)`));
  if (!match) return null;
  return verifySessionToken(match[1]);
}

function cookieFlags() {
  // Secure only in production; the local workshop runs over plain http.
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `Path=/; HttpOnly; SameSite=Lax${secure}`;
}

export function setSessionCookie(res, email) {
  const token = createSessionToken(email);
  if (!token) return false;
  res.setHeader("Set-Cookie", `${COOKIE_NAME}=${token}; ${cookieFlags()}; Max-Age=86400`);
  return true;
}

export function clearSessionCookie(res) {
  res.setHeader("Set-Cookie", `${COOKIE_NAME}=; ${cookieFlags()}; Max-Age=0`);
}
