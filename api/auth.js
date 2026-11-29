import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import dotenv from 'dotenv';
import { getSessionFromReq, setSessionCookie, clearSessionCookie, isSessionConfigured } from '../src/utils/session.js';

dotenv.config({ path: path.join(process.cwd(), '.env.local') });
dotenv.config();

function parseBody(req) {
  if (!req.body) return {};
  if (typeof req.body === 'string') {
    try {
      return JSON.parse(req.body);
    } catch {
      return {};
    }
  }
  return req.body;
}

function getAction(req) {
  try {
    return new URL(req.url, `https://${req.headers.host}`).searchParams.get('action');
  } catch {
    return null;
  }
}

function setAuthCookie(res) {
  // Signed HMAC session cookie (workshop_session). Returns false when
  // SESSION_SECRET is unset — login must fail closed in that case.
  return setSessionCookie(res, 'workshop-admin');
}

function clearAuthCookie(res) {
  clearSessionCookie(res);
}

function getConfiguredPassword() {
  return process.env.WORKSHOP_OVERRIDE_PASSWORD || process.env.WORKSHOP_PASSWORD || '';
}

function getResetCode() {
  return process.env.WORKSHOP_RESET_CODE || '';
}

function safeCompare(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) {
    crypto.timingSafeEqual(bufA, bufA);
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

function persistWorkshopPassword(password) {
  try {
    const envPath = path.join(process.cwd(), '.env.local');
    if (!fs.existsSync(envPath)) return;

    const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
    const updated = lines.map((line) => {
      if (line.startsWith('WORKSHOP_PASSWORD=')) {
        return `WORKSHOP_PASSWORD=${password}`;
      }
      return line;
    });

    if (!updated.some((line) => line.startsWith('WORKSHOP_PASSWORD='))) {
      updated.push(`WORKSHOP_PASSWORD=${password}`);
    }

    fs.writeFileSync(envPath, updated.join('\n'));
  } catch (error) {
    console.error('Failed to persist workshop password to .env.local:', error);
  }
}

function handleReset(req, res, body) {
  const resetCode = body.resetCode || req.headers['x-workshop-reset-code'] || '';
  const configuredResetCode = getResetCode();

  if (!configuredResetCode) {
    return res.status(500).json({ success: false, message: 'Password reset is not configured. Set WORKSHOP_RESET_CODE.' });
  }

  if (!safeCompare(resetCode, configuredResetCode)) {
    return res.status(403).json({ success: false, message: 'Invalid reset code.' });
  }

  const newPassword = body.newPassword || '';
  if (!newPassword || newPassword.length < 6) {
    return res.status(400).json({ success: false, message: 'New workshop password must be at least 6 characters.' });
  }

  process.env.WORKSHOP_OVERRIDE_PASSWORD = newPassword;
  persistWorkshopPassword(newPassword);

  return res.status(200).json({ success: true, message: 'Workshop password reset for this runtime.' });
}

function handleLogout(res) {
  clearAuthCookie(res);
  return res.status(200).json({ success: true, message: 'Logged out.' });
}

export default function handler(req, res) {
  const origin = req.headers.origin;
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  const action = getAction(req);

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method === 'GET') {
    // The session cookie is HMAC-signed; an unsigned or expired cookie
    // never counts as authenticated. When SESSION_SECRET is unset,
    // getSessionFromReq() always returns null (fail closed).
    const authenticated = Boolean(getSessionFromReq(req));
    return res.status(200).json({ authenticated });
  }

  if (req.method === 'POST') {
    const body = parseBody(req);
    const password = body.password || '';
    const loginAction = action === 'login' || body.action === 'login' || !action;

    if (action === 'reset' || body.action === 'reset') {
      return handleReset(req, res, body);
    }

    if (action === 'logout' || action === 'signout' || body.action === 'logout') {
      return handleLogout(res);
    }

    if (!loginAction) {
      return res.status(400).json({ success: false, message: 'Invalid auth action.' });
    }

    // Fail closed: without SESSION_SECRET no signed session can be
    // issued, so a correct password must not log anyone in.
    const configuredPassword = getConfiguredPassword();

    if (!configuredPassword) {
      return res.status(500).json({ success: false, message: 'Workshop password is not configured. Set WORKSHOP_PASSWORD.' });
    }

    if (!safeCompare(password, configuredPassword)) {
      return res.status(401).json({ success: false, message: 'Invalid password.' });
    }

    if (!isSessionConfigured()) {
      return res.status(500).json({ success: false, message: 'Workshop sessions are not configured. Set SESSION_SECRET.' });
    }

    if (!setAuthCookie(res)) {
      return res.status(500).json({ success: false, message: 'Could not create a workshop session.' });
    }
    return res.status(200).json({ success: true, message: 'Authenticated.' });
  }

  if (req.method === 'DELETE') {
    return handleLogout(res);
  }

  return res.status(405).json({ error: 'Method not allowed.' });
};
