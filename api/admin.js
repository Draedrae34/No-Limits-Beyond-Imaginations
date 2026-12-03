// api/admin.js — Single admin/workshop router (Vercel Hobby consolidation).
//
// The Vercel Hobby plan allows at most 12 serverless functions and this
// project had 19 api files (+ middleware). The workshop/admin endpoints are
// merged here behind one function and dispatched on ?route=<name>; the old
// URLs keep working via vercel.json rewrites, e.g. /api/auth ->
// /api/admin?route=auth. Every admin route keeps its original verifyAdmin
// gating, the signed workshop_session cookie (SESSION_SECRET), and the
// confirmation gating on mutating agent intents (needsConfirmation without
// confirm:true). No OpenAI anywhere — Lil Mystic's brain stays local Ollama
// (see api/ai.js). Handler bodies are verbatim moves from the files named
// in each section header; only the renames noted there were applied.
//
// Routes: auth, agent, autotuner, mass-products, products, messages,
// studio, logs, lil-mystic-client, run-routine.

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import dotenv from 'dotenv';
import { neon } from '@neondatabase/serverless';
import pool from '../src/utils/db.js';
import { verifyAdmin } from '../src/utils/auth.js';
import { auditLog } from '../src/utils/audit.js';
import { getSessionFromReq, setSessionCookie, clearSessionCookie, isSessionConfigured } from '../src/utils/session.js';
import { ensureProductsSchema, mapProductRow, pickIncomingImageUrl } from '../src/utils/products.js';
import { sendDiscordAlert } from '../utils/discord-alerts.js';
import {
  runCatalogSync, cleanupGibberish, runSiteAudit,
  testEndpoints, featureRecentProducts, setFeatured, applyMargin,
  isGibberish
} from '../src/workshop-product-tools.js';
import {
  runMassDraftsFromChat, runMassSyncFromChat, runRedesignFromChat,
  previewMassDrafts, previewMassSync, previewRedesign,
} from '../src/mass-products.js';
import { runOnDemandRoutine } from '../src/workshop-routines.js';
import {
  analyzeAndOptimize, getAutoTuningStatus, generatePredictions,
  getAIOptimizationStatus, runBatchOptimization, getOptimizationSuggestions,
  getLatencyHistory, applyBatchSizeAdjustment, applyScheduleAdjustment,
  applyCacheModeToggle,
} from '../src/auto-tuner.js';
import { getRoutineCostStats, getSystemHealthScore, getCurrentResourceUsage } from '../utils/resource-tracker.js';
import { runHourlyRoutine, runNightlyRoutine } from '../src/workshop-routines.js';
import {
  PRODUCT_TYPES,
  SEGMENTS,
  DEFAULT_TYPES,
  DEFAULT_RUN_LIMIT,
  MAX_RUN_LIMIT,
  planMassProducts,
  createDrafts,
  syncDrafts,
  planRedesign,
  createRedesignDrafts,
  verifyDrafts,
  getProductDetails,
  enableVariant,
} from '../src/mass-products.js';

// ================= auth — workshop login/logout/reset/status (was api/auth.js) =================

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
function authHandler(req, res) {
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

// ================= agent — Lil Mystic shop-tool intents + heartbeat (was api/agent.js) =================
// api/agent.js - Unified Lil Mystic Agent Core (intents + heartbeat + Discord alerts)
// POST actions: intent (chat), heartbeat
// GET actions: status, cost, health, resources
// Merged: agent + agent-heartbeat + resource-tracker endpoints

const INTENTS = [
  { keys: ['sync', 'catalog'], name: 'Sync Printify catalog', fn: runCatalogSync, mutating: true,
    preview: 'Pulls the Printify catalog, syncs it, and imports any new products into the local store.' },
  { keys: ['clean', 'gibberish', 'cleanup', 'junk'], name: 'Clean gibberish products', fn: cleanupGibberish, mutating: true,
    preview: previewGibberishCleanup },
  // "Make products" is the staged mass-products flow now: chat creates
  // DRAFTS in the workshop from his designs (never random logos, never
  // straight to Printify). Pushing drafts to Printify is a separate
  // explicit step ("publish the drafts"). The old random-logo generator
  // (generateNewProducts) is still used by the nightly routine only.
  { keys: ['generate', 'create', 'build', 'new product', 'cosmic', 'mass', 'bulk', 'mass products', 'bulk products'], name: 'Make mass products from my designs', fn: runMassDraftsFromChat, mutating: true,
    preview: previewMassDrafts },
  { keys: ['publish drafts', 'push drafts', 'push to printify', 'send to printify', 'publish'], name: 'Sync drafts to Printify', fn: runMassSyncFromChat, mutating: true,
    preview: previewMassSync },
  // "Redesign my products" remakes the existing Printify products with new
  // artwork: same product type → updated in place; different type →
  // recreated and the old one unpublished. Drafts only — sync is separate.
  { keys: ['redesign', 'remake', 'redo my products', 'update my products', 'new artwork', 'new art on'], name: 'Redesign existing products with new artwork', fn: runRedesignFromChat, mutating: true,
    preview: previewRedesign },
  { keys: ['audit', 'check', 'health', 'status'], name: 'Run full site audit', fn: runSiteAudit },
  { keys: ['test', 'endpoint', 'ping', 'api'], name: 'Test API endpoints', fn: testEndpoints },
  { keys: ['feature', 'highlight', 'showcase'], name: 'Feature recent products', fn: () => featureRecentProducts(3), mutating: true,
    preview: 'Clears the featured flag on every product, then features the 3 most recent active products.' },
  { keys: ['margin', 'price', 'reprice'], name: 'Apply margin markup', fn: () => applyMargin(20), mutating: true,
    preview: previewMarginApply },
  { keys: ['routine', 'sweep', 'full system', 'nightly'], name: 'Run full system routine', fn: runOnDemandRoutine, mutating: true,
    preview: 'Runs the full system routine: site audit, catalog sync, gibberish cleanup, endpoint tests, and featured rotation — it changes the store.' },
  { keys: ['optimize', 'tuning', 'self-tune', 'auto-tune'], name: 'Analyze system optimization', fn: analyzeAndOptimize, mutating: true,
    preview: 'Runs the auto-tuner: it may change batch sizes, routine schedules, cache mode, and product prices/descriptions.' },
  { keys: ['predict', 'forecast', 'future'], name: 'Predict issues', fn: generatePredictions },
  { keys: ['cost', 'expense', 'spend'], name: 'Show cost analytics', fn: () => getRoutineCostStats(30) },
  { keys: ['performance', 'metrics', 'stats'], name: 'System performance score', fn: getSystemHealthScore },
  { keys: ['memorize', 'photographic', 'remember'], name: 'Memorize (photographic memory)', fn: memorizeContent },
  { keys: ['copycat', 'mimic'], name: 'Copycat (repeat back)', fn: copycatContent },
  { keys: ['upgrade', 'self-upgrade'], name: 'Self-upgrade', fn: selfUpgradeContent },
];

// --- Confirmation previews (read-only: they describe a mutating step
// without running it) ------------------------------------------------------
async function previewGibberishCleanup() {
  try {
    await ensureProductsSchema(pool);
    const result = await pool.query('SELECT name FROM products');
    const gibberish = result.rows.filter(r => isGibberish(r.name));
    if (!gibberish.length) return 'No local products look like gibberish — nothing would be deleted.';
    const names = gibberish.slice(0, 5).map(r => r.name).join(', ');
    const suffix = gibberish.length > 5 ? ` (first 5: ${names})` : `: ${names}`;
    return `Would permanently delete ${gibberish.length} local product(s) flagged as gibberish${suffix}.`;
  } catch (err) {
    return `Would delete local products flagged as gibberish (could not count them first: ${err.message}).`;
  }
}

async function previewMarginApply() {
  try {
    const result = await pool.query('SELECT COUNT(*)::int AS count FROM products WHERE active = true');
    const count = result.rows[0]?.count || 0;
    return `Would raise the price of ${count} active product(s) by 20%.`;
  } catch (err) {
    return `Would raise the price of all active products by 20% (could not count them first: ${err.message}).`;
  }
}

async function getCurrentUser(req) {
  const authHeader = req.headers.authorization || '';
  if (await verifyAdmin(req)) {
    if (authHeader.startsWith('Bearer ')) return 'api-user';
    return 'admin';
  }
  return null;
}

async function logAction(user, action, outcome, req) {
  try {
    await pool.query(
      `INSERT INTO action_logs (user_email, action, outcome, ip, user_agent, created_at)
       VALUES ($1, $2, $3, $4, $5, NOW())`,
      [user, action, outcome, req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown', req.headers['user-agent'] || '']
    );
  } catch (err) {
    console.error('Failed to log action:', err.message);
  }
}

function getQueryParams(req) {
  if (req.query && Object.keys(req.query).length > 0) {
    return req.query;
  }
  try {
    return Object.fromEntries(new URL(req.url, 'http://localhost').searchParams.entries());
  } catch (err) {
    return {};
  }
}

// --- Real memory / copycat handlers (in-session only, no DB) ----------------
// These intents used to call analyzeAndOptimize (the auto-tuner) while
// claiming to ingest memory or mimic the user. They now do what they say.
// The server cannot reach the browser's window.lilMystic memory object, so
// each handler returns a structured `memory` payload in its result for the
// caller to apply, and the summary confirms what was remembered/copied.
// The workshop chat handles these same commands in-session in the browser
// (workshop.js parseMysticMemoryCommand). Nothing is written to any
// database — in-session only, by design.

function stripLeadingKeyword(message, keywords) {
  let text = (message || '').trim();
  for (const kw of keywords) {
    const re = new RegExp(`^${kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b[\\s:,-]*`, 'i');
    if (re.test(text)) return text.replace(re, '').trim();
  }
  return text;
}

function splitLabelContent(text) {
  // "label: content" form; otherwise auto label and the whole text is content.
  const colon = text.indexOf(':');
  if (colon > 0 && colon < 60) {
    const label = text.slice(0, colon).trim();
    const body = text.slice(colon + 1).trim();
    if (body) return { label, content: body };
  }
  return { label: `memory-${Date.now()}`, content: text };
}

function memorizeContent(message) {
  const text = stripLeadingKeyword(message, ['memorize', 'photographic memory', 'photographic', 'remember', 'store']);
  if (!text) {
    return { ok: false, summary: 'Nothing to remember — tell me what to memorize after the word “remember”.' };
  }
  const { label, content } = splitLabelContent(text);
  return {
    ok: true,
    summary: `Remembered “${label}”: ${content.slice(0, 140)}${content.length > 140 ? '…' : ''}`,
    memory: { type: 'remember', label, content },
  };
}

function copycatContent(message) {
  const text = stripLeadingKeyword(message, ['copycat', 'mimic', 'copy this', 'repeat after me']);
  if (!text) {
    return { ok: false, summary: 'Nothing to copy — give me the words after “copycat”.' };
  }
  return {
    ok: true,
    // The reply IS the copied content — that is what copycat means.
    summary: text,
    echo: text,
    memory: { type: 'copy', label: `copy-${Date.now()}`, content: text },
  };
}

function selfUpgradeContent(message) {
  const text = stripLeadingKeyword(message, ['self-upgrade', 'self upgrade', 'upgrade']);
  const level = text || 'adaptive core';
  return {
    ok: true,
    summary: `Lil Mystic upgraded herself to “${level}”. No storage department needed — the upgrade lives in this session.`,
    memory: { type: 'upgrade', level },
  };
}

function parseIntent(message, toolHint) {
  const steps = [];
  if (toolHint) {
    const mapped = INTENTS.find(i => i.keys.includes(toolHint));
    if (mapped) steps.push({ name: mapped.name, fn: mapped.fn, key: mapped.keys[0], mutating: mapped.mutating, preview: mapped.preview });
  } else {
    const lower = message.toLowerCase();
    const seen = new Set();
    for (const intent of INTENTS) {
      if (intent.keys.some(k => lower.includes(k))) {
        if (!seen.has(intent.name)) {
          steps.push({ name: intent.name, fn: intent.fn, key: intent.keys[0], mutating: intent.mutating, preview: intent.preview });
          seen.add(intent.name);
        }
      }
    }
  }
  return steps;
}

// --- Intent Handler ---
async function handleIntent(req, res, body, user) {
  const { action, message = '', toolHint, context } = body;

  // Chat moved to /api/ai/chat (multi-turn, persona system prompt, streaming
  // via /api/ai/stream). /api/agent is shop tool intents only now.
  if (action === 'chat') {
    return res.status(410).json({ error: 'Chat moved to /api/ai/chat', reply: null });
  }

  const steps = parseIntent(message, toolHint);

  if (!steps.length) {
    return res.json({ messages: ['No shop tool matched that request. Try a shop command (sync, generate, audit, reprice) — or chat with Lil Mystic in the Mystic panel.'], actionsRun: [], count: 0 });
  }

  // Confirmation gating: a mutating shop step (create/generate, delete,
  // reprice, sync, feature, routine, auto-tune) must NOT execute without
  // an explicit `confirm: true` in the request. Without it, nothing runs
  // — not even the read-only steps in the same request — and the caller
  // gets a preview of exactly what would happen. Read-only intents
  // (audit, predictions, cost, performance) and the in-session memory
  // intents (memorize, copycat, upgrade) run without confirmation.
  const mutatingSteps = steps.filter(s => s.mutating);
  if (mutatingSteps.length && body.confirm !== true) {
    const previews = [];
    for (const step of mutatingSteps) {
      const text = typeof step.preview === 'function' ? await step.preview(message) : (step.preview || step.name);
      previews.push(`• ${step.name}: ${text}`);
    }
    return res.json({
      success: true,
      needsConfirmation: true,
      messages: [
        '⚠️ These actions change your live store. Nothing has run yet.',
        ...previews,
        'To run them, send the same request again with "confirm": true.',
      ],
      pendingActions: mutatingSteps.map(s => s.key),
      actionsRun: [],
      count: 0,
    });
  }

  const messages = [];
  const actionsRun = [];
  const memoryActions = [];

  for (const step of steps) {
    try {
      messages.push(`▶ ${step.name}…`);
      // Intent fns take (message, context): chat callers pass designs in
      // context.designs. Existing fns ignore the second argument.
      const result = await step.fn(message, body.context || {});
      actionsRun.push(step.key);
      if (result?.memory) memoryActions.push(result.memory);
      if (result?.ok) {
        messages.push(`✅ ${step.name}: ${result.summary || 'Done.'}`);
        await logAction('admin', step.key, 'success', req);
      } else {
        messages.push(`⚠️ ${step.name} returned issue: ${result?.summary || 'Unknown.'}`);
        await logAction('admin', step.key, 'failed', req);
      }
    } catch (err) {
      console.error(`Tool [${step.name}] error:`, err);
      messages.push(`❌ ${step.name} failed: ${err.message}`);
      await logAction('admin', step.key, `error:${err.message}`, req);
      
      // Discord alert on tool failure
      await sendDiscordAlert('error', `Agent Tool Failed: ${step.name}`, [
        { name: 'Tool', value: step.name, inline: true },
        { name: 'Error', value: err.message.slice(0,200), inline: false }
      ]);
    }
  }

  return res.json({ messages, actionsRun, count: steps.length, ...(memoryActions.length ? { memory: memoryActions } : {}) });
}

// --- Heartbeat Handler ---
async function handleHeartbeat(req, res) {
  const ENDPOINTS = [
    '/api/printify?action=status',
    '/api/shop',
    '/api/orders',
    '/api/messages',
    '/api/logs?action=routine'
  ];

  async function measureLatency(url) {
    const start = Date.now();
    try {
      const r = await fetch(url, { method: 'GET' });
      return { url, ok: r.ok, latency: Date.now() - start, status: r.status };
    } catch (e) {
      return { url, ok: false, latency: Date.now() - start, error: e.message };
    }
  }

  const results = await Promise.all(ENDPOINTS.map(measureLatency));
  const slow = results.filter(r => r.latency > 500);
  const errors = results.filter(r => !r.ok);

  // DB checks
  await ensureProductsSchema(pool);
  const lastHour = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const recent = await pool.query(
    `SELECT routine_type, duration_ms, auto_fixes FROM routine_logs WHERE created_at >= $1 ORDER BY created_at DESC`,
    [lastHour]
  );
  const hourlyCount = recent.rows.filter(r => r.routine_type === 'hourly').length;

  const alerts = [];
  errors.forEach(e => alerts.push({ type: 'error', message: `Endpoint down: ${e.url}` }));
  slow.forEach(s => alerts.push({ type: 'warning', message: `Slow: ${s.url} (${s.latency}ms)` }));
  if (hourlyCount === 0) alerts.push({ type: 'warning', message: 'No hourly runs in last hour' });

  const errorCount = alerts.filter(a => a.type === 'error').length;
  const health = errorCount ? 'critical' : alerts.length ? 'degraded' : 'healthy';

  // Discord alert if critical
  if (health === 'critical' && errors.length > 0) {
    await sendDiscordAlert('error', 'NLBL System Critical — Endpoints Down', 
      errors.map(e => ({ name: e.url, value: `Status ${e.status || 'ERR'}`, inline: true })),
      `Multiple endpoints are failing. Immediate investigation required.`
    );
  }

  console.log(`🌌 [Lil Mystic Heartbeat] Health: ${health}, Alerts: ${alerts.length}`);
  return res.json({ health, alerts, timestamp: new Date().toISOString() });
}

// --- Main Handler ---
async function agentHandler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (req.method === 'OPTIONS') return res.status(200).end();

  const query = getQueryParams(req);
  // Auth check
  const user = await getCurrentUser(req);
  if (!user) {
    return res.status(401).json({ error: 'Authentication required' });
  }

  try {
    if (req.method === 'POST') {
      let body = req.body || {};
      if (typeof body === 'string') body = JSON.parse(body);
      const { action } = body;

      if (action === 'heartbeat') {
        console.log(`🌌 [Lil Mystic] Heartbeat triggered by ${user}`);
        return await handleHeartbeat(req, res);
      }

      // Default: handle intent (chat)
      return await handleIntent(req, res, body, user);
    }

    if (req.method === 'GET') {
      const { action } = query;
      if (action === 'status') {
        const status = await getAutoTuningStatus();
        return res.json(status);
      }
      if (action === 'cost') {
        const days = parseInt(query.days) || 30;
        const stats = await getRoutineCostStats(days);
        return res.json(stats);
      }
      if (action === 'health') {
        const health = await getSystemHealthScore();
        return res.json(health);
      }
      if (action === 'resources') {
        const usage = getCurrentResourceUsage();
        return res.json(usage);
      }
    }

    return res.status(405).json({ error: 'Method not allowed' });
  } catch (err) {
    console.error('🌌 [Lil Mystic] Handler error:', err);
    
    // Discord alert for unhandled exceptions
    await sendDiscordAlert('error', 'Lil Mystic Unhandled Exception', [
      { name: 'Endpoint', value: req.url || 'unknown', inline: true },
      { name: 'Method', value: req.method, inline: true },
      { name: 'Error', value: err.message.slice(0,300), inline: false }
    ], `An unhandled exception occurred in the agent. Check logs for full stack trace.`);
    
    return res.status(500).json({ error: err.message });
  }
}

// ================= auto-tuner — HTTP dispatch only; engine fns live in src/auto-tuner.js (was api/auto-tuner.js handler) =================
async function autoTunerHandler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(200).end();

  // Admin-only: this endpoint mutates adaptive_config, adaptive_schedule
  // and cached_catalog (and can reprice products via batch optimization).
  // It used to be public — anyone could change tuning and catalog state.
  // Internal callers (api/agent.js, api/run-routine.js) import the
  // functions directly and are unaffected by this HTTP gate.
  if (!(await verifyAdmin(req))) {
    return res.status(401).json({ error: 'Authentication required' });
  }

  const { action } = req.body || {};
  const { queryAction } = req.query || {};

  try {
    // Analyze + optimize (full auto-tuning cycle)
    if (action === 'analyze' || queryAction === 'analyze') {
      const result = await analyzeAndOptimize();
      return res.status(200).json(result);
    }

    // Status
    if (action === 'status' || queryAction === 'status') {
      const status = await getAutoTuningStatus();
      const aiStatus = await getAIOptimizationStatus();
      return res.status(200).json({ ...status, aiStatus });
    }

    // AI batch optimization
    if (action === 'optimize' || queryAction === 'optimize') {
      const limit = (req.body?.limit) || (req.query?.limit) || 20;
      const result = await runBatchOptimization(parseInt(limit));
      return res.status(200).json(result);
    }

    // Predictive alerts
    if (action === 'predict' || queryAction === 'predict') {
      const result = await generatePredictions();
      return res.status(200).json(result);
    }

    // Optimization suggestions
    if (action === 'suggestions' || queryAction === 'suggestions') {
      const result = await getOptimizationSuggestions();
      return res.status(200).json(result);
    }

    // Get latency history
    if (action === 'latency-history' || queryAction === 'latency-history') {
      const hours = (req.body?.hours) || (req.query?.hours) || 24;
      const result = await getLatencyHistory(parseInt(hours));
      return res.status(200).json({ history: result });
    }

    // Apply specific adjustment (admin)
    if (action === 'apply-batch') {
      const { batchSize } = req.body;
      const result = await applyBatchSizeAdjustment(batchSize);
      return res.status(200).json(result);
    }
    if (action === 'apply-schedule') {
      const { routine, cron, reason } = req.body;
      const result = await applyScheduleAdjustment(routine, cron, reason);
      return res.status(200).json(result);
    }
    if (action === 'toggle-cache') {
      const { enabled } = req.body;
      const result = await applyCacheModeToggle(enabled);
      return res.status(200).json(result);
    }

    return res.status(400).json({ error: 'Unknown action. Available: analyze, status, optimize, predict, suggestions, latency-history, apply-batch, apply-schedule, toggle-cache' });

  } catch (err) {
    console.error('Auto-Tuner API Error:', err);
    return res.status(500).json({ error: err.message });
  }
}

// ================= mass-products — staged bulk pipeline (was api/mass-products.js) =================
// api/mass-products.js — Staged bulk product pipeline (workshop-first).
//
//   Step 1 — plan:   dry-run preview of designs x product types against the
//                    live Printify catalog. Read-only, no confirm needed.
//   Step 2 — drafts: assemble the planned products as drafts in the local
//                    products DB for review/edit. No Printify writes.
//   Step 3 — sync:   push finished drafts to Printify (create + publish)
//                    and refresh the shop catalog cache.
//
// Admin-gated with verifyAdmin like every other workshop endpoint — there
// is no public route here. Steps 2 and 3 are live mutations: they run ONLY
// with an explicit "confirm": true, and without it the caller gets a
// preview of exactly what would happen (same gating pattern as /api/agent).

function parseMassBody(req) {
  let body = req.body || {};
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { body = {}; }
  }
  return body;
}
async function massProductsHandler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (req.method === 'OPTIONS') return res.status(200).end();

  if (!(await verifyAdmin(req))) {
    return res.status(401).json({ error: 'Authentication required' });
  }

  try {
    if (req.method === 'GET') {
      // product-detail also works over GET (read-only, still admin-gated):
      // /api/mass-products?step=product-detail&productIds=id1,id2 — so a
      // signed-in browser can open it as a plain link, no console needed.
      const q = req.query || {};
      if (String(q.step || '').toLowerCase() === 'product-detail') {
        const ids = String(q.productIds || '').split(',').map((s) => s.trim()).filter(Boolean);
        const result = await getProductDetails({ productIds: ids });
        return res.status(200).json({ success: true, ...result });
      }
      // enable-variant also works over GET so a signed-in browser can run
      // it as a plain link — but it WRITES (enables one variant on a live
      // product), so it only runs with an explicit &confirm=true. Without
      // it, this returns a preview of what would happen.
      if (String(q.step || '').toLowerCase() === 'enable-variant') {
        const productId = String(q.productId || '').trim();
        if (!productId) return res.status(400).json({ error: 'productId is required.' });
        if (String(q.confirm || '').toLowerCase() === 'true') {
          const result = await enableVariant({ productId, variantId: q.variantId || undefined });
          return res.status(200).json({ success: true, ...result });
        }
        const detail = await getProductDetails({ productIds: [productId] });
        const product = detail.products[0];
        const enabledCount = (product?.variants || []).filter((v) => v.is_enabled).length;
        const firstDisabled = enabledCount === 0 ? (product?.variants || []).find((v) => !v.is_enabled) : null;
        return res.status(200).json({
          success: true,
          step: 'enable-variant',
          needsConfirmation: true,
          productId,
          title: product?.title || '',
          enabledCount,
          variantCount: (product?.variants || []).length,
          wouldEnable: firstDisabled ? { id: firstDisabled.id, title: firstDisabled.title } : null,
          messages: [
            '⚠️ This enables one variant on the live Printify product so a redesign update can go through. It changes nothing else (same title, price, artwork, positions).',
            enabledCount > 0 ? `Already has ${enabledCount} enabled variant(s) — nothing to change.` : `Would enable variant ${firstDisabled.id} (${firstDisabled.title}).`,
            'To run it, open the same link with &confirm=true added.',
          ],
        });
      }
      await ensureProductsSchema(pool);
      const counts = await pool.query(
        `SELECT status, COUNT(*)::int AS count FROM products GROUP BY status`
      );
      const byStatus = {};
      for (const row of counts.rows) byStatus[row.status || 'live'] = row.count;
      return res.status(200).json({
        success: true,
        productTypes: PRODUCT_TYPES.map((t) => ({ key: t.key, label: t.label, segment: t.segment })),
        segments: SEGMENTS,
        defaultTypes: DEFAULT_TYPES,
        draftCounts: byStatus,
        steps: ['plan', 'drafts', 'sync', 'redesign-plan', 'redesign-drafts', 'verify', 'product-detail', 'enable-variant'],
        note: 'plan = dry-run preview (read-only). drafts = create drafts in the workshop (needs confirm:true). sync = push drafts to Printify + publish (needs confirm:true). redesign-plan = dry-run preview of remaking existing products with new artwork. redesign-drafts = draft the remakes (needs confirm:true). verify = re-check synced products against their drafts (read-only). product-detail = raw Printify record (variants + print areas) for given productIds (read-only). enable-variant = enable one variant on a live product so its redesign update can go through (needs confirm:true; changes nothing else).',
      });
    }

    if (req.method !== 'POST') {
      return res.status(405).json({ error: 'Method not allowed' });
    }

    const body = parseMassBody(req);
    const step = String(body.step || 'plan').toLowerCase();
    if (!['plan', 'drafts', 'sync', 'redesign-plan', 'redesign-drafts', 'verify', 'product-detail', 'enable-variant'].includes(step)) {
      return res.status(400).json({ error: `Unknown step '${step}'. Use 'plan', 'drafts', 'sync', 'redesign-plan', 'redesign-drafts', 'verify', 'product-detail', or 'enable-variant'.` });
    }

    // Step 1 — plan: dry run, read-only, no confirmation needed.
    if (step === 'plan') {
      const plan = await planMassProducts({ designs: body.designs, types: body.types, deps: { db: pool } });
      return res.status(200).json({ success: true, step: 'plan', ...plan });
    }

    // Redesign plan: dry run, read-only, no confirmation needed.
    if (step === 'redesign-plan') {
      const plan = await planRedesign({ designs: body.designs, mapping: body.mapping, deps: { db: pool } });
      return res.status(200).json({ success: true, step: 'redesign-plan', ...plan });
    }

    // Verify: read-only audit of synced products against their drafts.
    if (step === 'verify') {
      const result = await verifyDrafts({});
      return res.status(200).json({ success: true, ...result });
    }

    // Product detail: read-only diagnostic — raw Printify record
    // (variants + print areas) for the given productIds. No confirm needed.
    if (step === 'product-detail') {
      const result = await getProductDetails({ productIds: body.productIds });
      return res.status(200).json({ success: true, ...result });
    }

    // Steps 2, 3 and redesign-drafts mutate state — they need an explicit confirmation.
    if (body.confirm !== true) {
      if (step === 'drafts') {
        const plan = await planMassProducts({ designs: body.designs, types: body.types, deps: { db: pool } });
        return res.status(200).json({
          success: true,
          step: 'drafts',
          needsConfirmation: true,
          plan,
          messages: [
            '⚠️ This creates drafts in your workshop. Nothing has been created yet.',
            plan.summary,
            'To create them, send the same request again with "confirm": true.',
          ],
        });
      }
      if (step === 'redesign-drafts') {
        const plan = await planRedesign({ designs: body.designs, mapping: body.mapping, deps: { db: pool } });
        return res.status(200).json({
          success: true,
          step: 'redesign-drafts',
          needsConfirmation: true,
          plan,
          messages: [
            '⚠️ This drafts remakes of your existing products in the workshop. Nothing has been created yet.',
            plan.summary,
            'To create them, send the same request again with "confirm": true.',
          ],
        });
      }
      if (step === 'enable-variant') {
        const detail = await getProductDetails({ productIds: [String(body.productId || '')] });
        const product = detail.products[0];
        const enabledCount = (product?.variants || []).filter((v) => v.is_enabled).length;
        const firstDisabled = enabledCount === 0 ? (product?.variants || []).find((v) => !v.is_enabled) : null;
        return res.status(200).json({
          success: true,
          step: 'enable-variant',
          needsConfirmation: true,
          productId: String(body.productId || ''),
          title: product?.title || '',
          wouldEnable: firstDisabled ? { id: firstDisabled.id, title: firstDisabled.title } : null,
          messages: [
            '⚠️ This enables one variant on the live Printify product so a redesign update can go through. It changes nothing else (same title, price, artwork, positions).',
            enabledCount > 0 ? `Already has ${enabledCount} enabled variant(s) — nothing to change.` : `Would enable variant ${firstDisabled.id} (${firstDisabled.title}).`,
            'To run it, send the same request again with "confirm": true.',
          ],
        });
      }
      const preview = await previewMassSync();
      return res.status(200).json({
        success: true,
        step: 'sync',
        needsConfirmation: true,
        messages: [
          '⚠️ This pushes drafts to Printify (create + publish). Nothing has run yet.',
          `• Sync drafts to Printify: ${preview}`,
          'To run it, send the same request again with "confirm": true.',
        ],
        pendingActions: ['sync'],
      });
    }

    if (step === 'drafts') {
      const result = await createDrafts({ designs: body.designs, types: body.types, deps: { db: pool } });
      return res.status(200).json({ success: true, ...result });
    }

    if (step === 'redesign-drafts') {
      const result = await createRedesignDrafts({ designs: body.designs, mapping: body.mapping, deps: { db: pool } });
      return res.status(200).json({ success: true, ...result });
    }

    if (step === 'enable-variant') {
      if (!body.productId) return res.status(400).json({ error: 'productId is required.' });
      const result = await enableVariant({ productId: body.productId, variantId: body.variantId });
      return res.status(200).json({ success: true, ...result });
    }

    // step === 'sync'
    const limit = body.limit === undefined ? DEFAULT_RUN_LIMIT : body.limit;
    if (Number.isNaN(parseInt(limit, 10)) || parseInt(limit, 10) < 1 || parseInt(limit, 10) > MAX_RUN_LIMIT) {
      return res.status(400).json({ error: `limit must be between 1 and ${MAX_RUN_LIMIT}` });
    }
    const result = await syncDrafts({ ids: body.ids, limit });
    return res.status(200).json({ success: true, ...result });
  } catch (err) {
    console.error('🌌 [Mass Products] Error:', err.message);
    return res.status(500).json({ error: err.message });
  }
}

// ================= products — workshop product CRUD; GET list stays public (was api/products.js) =================

function parseProductsBody(req) {
  if (!req.body) return {};
  if (typeof req.body === "string") {
    try {
      return JSON.parse(req.body);
    } catch {
      return {};
    }
  }
  return req.body;
}

async function listProducts(req, res) {
   // MASTER BYPASS: No auth required for public product list
   await ensureProductsSchema(pool);
   const result = await pool.query("SELECT * FROM products ORDER BY created_at DESC, id DESC");
   return res.status(200).json({
     success: true,
     products: result.rows.map(mapProductRow),
   });
 }

async function createProduct(req, res) {
  if (!(await verifyAdmin(req))) {
    return res.status(401).json({ error: "Authentication required" });
  }

  await ensureProductsSchema(pool);
  const body = parseProductsBody(req);
  const { name, description = "", price, category = "", active = true, featured = false } = body;
  const { imageUrl } = pickIncomingImageUrl(body);

  if (!name || price === undefined || price === null || price === "") {
    return res.status(400).json({ success: false, error: "Name and price are required." });
  }

  const result = await pool.query(
    `INSERT INTO products (name, description, price, category, image_url, image_filename, active, featured)
     VALUES ($1, $2, $3, $4, $5, $5, $6, $7)
     RETURNING *`,
    [name, description, price, category, imageUrl, Boolean(active), Boolean(featured)]
  );

  return res.status(201).json({ success: true, product: mapProductRow(result.rows[0]) });
}

async function handleProductById(req, res, id) {
  if (!(await verifyAdmin(req))) {
    return res.status(401).json({ error: "Authentication required" });
  }

  await ensureProductsSchema(pool);
  const body = parseProductsBody(req);

  if (req.method === "GET") {
    const result = await pool.query("SELECT * FROM products WHERE id = $1", [id]);
    if (!result.rows.length) {
      return res.status(404).json({ success: false, error: "Product not found." });
    }
    return res.status(200).json({ success: true, product: mapProductRow(result.rows[0]) });
  }

  if (req.method === "PUT") {
    const { name, description, price, category, featured } = body;
    const active = typeof body.active === "boolean" ? body.active : null;
    const { imageUrl } = pickIncomingImageUrl(body);

    const result = await pool.query(
      `UPDATE products
       SET name = COALESCE($1, name),
           description = COALESCE($2, description),
           price = COALESCE($3, price),
           category = COALESCE($4, category),
           image_url = COALESCE($5, image_url),
           image_filename = COALESCE($5, image_filename),
           active = COALESCE($6, active),
           featured = COALESCE($7, featured)
       WHERE id = $8
       RETURNING *`,
      [name ?? null, description ?? null, price ?? null, category ?? null, imageUrl ?? null, active, featured ?? null, id]
    );

    if (!result.rows.length) {
      return res.status(404).json({ success: false, error: "Product not found." });
    }
    return res.status(200).json({ success: true, product: mapProductRow(result.rows[0]) });
  }

  if (req.method === "DELETE") {
    const result = await pool.query("DELETE FROM products WHERE id = $1 RETURNING id", [id]);
    if (!result.rows.length) {
      return res.status(404).json({ success: false, error: "Product not found." });
    }
    return res.status(200).json({ success: true });
  }

  return res.status(405).json({ success: false, error: "Method not allowed." });
}
async function productsHandler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  if (req.method === "OPTIONS") return res.status(200).end();

  try {
    const id = req.query?.id;
    if (id) return handleProductById(req, res, id);
    if (req.method === "GET") return listProducts(req, res);
    if (req.method === "POST") return createProduct(req, res);
    return res.status(405).json({ success: false, error: "Method not allowed." });
  } catch (err) {
    console.error("Products API Error:", err);
    return res.status(500).json({ success: false, error: err.message });
  }
}

// ================= messages — message wall + gallery actions (was api/messages.js) =================

let sqlClient;
function getSql() {
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL is not configured');
  }
  sqlClient ||= neon(process.env.DATABASE_URL);
  return sqlClient;
}
const sql = (...args) => getSql()(...args);

async function ensureMessagesSchema() {
  await sql(`
    CREATE TABLE IF NOT EXISTS messages (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      message TEXT NOT NULL,
      font TEXT DEFAULT 'Space Grotesk',
      color TEXT DEFAULT '#f5e9ff',
      approved BOOLEAN DEFAULT FALSE,
      hidden BOOLEAN DEFAULT FALSE,
      admin_notes TEXT DEFAULT '',
      created_at TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  await sql(`ALTER TABLE messages ADD COLUMN IF NOT EXISTS font TEXT DEFAULT 'Space Grotesk'`);
  await sql(`ALTER TABLE messages ADD COLUMN IF NOT EXISTS color TEXT DEFAULT '#f5e9ff'`);
  await sql(`ALTER TABLE messages ADD COLUMN IF NOT EXISTS approved BOOLEAN DEFAULT FALSE`);
  await sql(`ALTER TABLE messages ADD COLUMN IF NOT EXISTS hidden BOOLEAN DEFAULT FALSE`);
  await sql(`ALTER TABLE messages ADD COLUMN IF NOT EXISTS admin_notes TEXT DEFAULT ''`);
  await sql(`ALTER TABLE messages ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT NOW()`);
  // Auto-approve: every tribute shows on the wall instantly (owner's call,
  // 2026-12-03). Approve anything still sitting pending from before the change.
  await sql(`UPDATE messages SET approved = TRUE WHERE approved = FALSE`);
}

const actions = {
  // 🕯️ LIST MESSAGES
  list: async (req, res) => {
    await ensureMessagesSchema();
    const { filter, q } = req.query;
    const isAdmin = await verifyAdmin(req);
    let where = [];
    let params = [];
    let i = 1;

    if (!isAdmin) where.push(`approved = TRUE AND hidden = FALSE`);
    else if (filter === 'approved') where.push(`approved = TRUE AND hidden = FALSE`);
    else if (filter === 'hidden') where.push(`hidden = TRUE`);
    else if (filter === 'unapproved' || filter === 'pending') where.push(`approved = FALSE`);

    if (q) {
      where.push(`(name ILIKE $${i} OR message ILIKE $${i})`);
      params.push(`%${q}%`);
      i++;
    }

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const rows = await sql(
      `SELECT id, name, message, font, color, created_at, approved, hidden, admin_notes
       FROM messages
       ${whereSql}
       ORDER BY created_at DESC`,
      params
    );

    return res.status(200).json({ success: true, messages: rows });
  },

  // 🕯️ ADD MESSAGE
  add: async (req, res) => {
    await ensureMessagesSchema();
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
    const { name, message, font, color } = body;

    if (!name || !message)
      return res.status(400).json({ success: false, error: 'Missing fields' });

    const rows = await sql(
      `INSERT INTO messages (name, message, font, color, approved, hidden)
       VALUES ($1, $2, $3, $4, TRUE, FALSE)
       RETURNING *`,
      [name, message, font || 'Rajdhani', color || '#FFD700']
    );

    return res.status(201).json({ success: true, message: rows[0] });
  },

  // 🕯️ UPDATE MESSAGE (ADMIN ONLY — was ungated in api/messages.js;
  // the workshop sends credentials, the public wall never calls this)
  update: async (req, res) => {
    if (!(await verifyAdmin(req))) return res.status(401).json({ error: 'Unauthorized' });
    const { id, approved, hidden, admin_notes } = req.body;
    if (!id) return res.status(400).json({ success: false, error: 'Missing id' });

    const rows = await sql(
      `UPDATE messages
       SET approved = COALESCE($2, approved),
           hidden = COALESCE($3, hidden),
           admin_notes = COALESCE($4, admin_notes)
       WHERE id = $1
       RETURNING *`,
      [id, approved, hidden, admin_notes]
    );

    if (!rows.length) return res.status(404).json({ success: false, error: 'Message not found' });
    return res.status(200).json({ success: true, message: rows[0] });
  },

  // 🕯️ DELETE MESSAGE (ADMIN ONLY — was ungated in api/messages.js)
  delete: async (req, res) => {
    if (!(await verifyAdmin(req))) return res.status(401).json({ error: 'Unauthorized' });
    const { id } = req.body;
    if (!id) return res.status(400).json({ success: false, error: 'Missing id' });

    const rows = await sql(`DELETE FROM messages WHERE id = $1 RETURNING id`, [id]);
    if (!rows.length)
      return res.status(404).json({ success: false, error: 'Message not found' });

return res.status(200).json({ success: true });
   },

  // 🕯️ HIDE SPECIFIC MESSAGE (ADMIN ONLY — was an unauthenticated bypass in api/messages.js)
  hideSpecific: async (req, res) => {
    if (!(await verifyAdmin(req))) return res.status(401).json({ error: 'Unauthorized' });
    const { id } = req.query;
    if (!id) return res.status(400).json({ success: false, error: 'Missing id' });

    const rows = await sql(`UPDATE messages SET hidden = TRUE WHERE id = $1 RETURNING id`, [id]);
    if (!rows.length)
      return res.status(404).json({ success: false, error: 'Message not found' });

    return res.status(200).json({ success: true });
  },

  // 🕯️ GALLERY LIST
  galleryList: async (req, res) => {
    const rows = await sql(`SELECT * FROM gallery ORDER BY uploaded_at DESC`);
    return res.status(200).json({ success: true, gallery: rows });
  },

  // 🕯️ GALLERY ADD (ADMIN)
  galleryAdd: async (req, res) => {
    if (!(await verifyAdmin(req))) return res.status(401).json({ error: 'Unauthorized' });

    const { url, caption } = req.body;
    if (!url) return res.status(400).json({ error: 'Missing url' });

    const rows = await sql(
      `INSERT INTO gallery (image_url, filename, cosmic_text) VALUES ($1, $1, $2) RETURNING *`,
      [url, caption || 'A moment frozen in time...']
    );

    return res.status(201).json({ success: true, item: rows[0] });
  },

  // 🕯️ GALLERY DELETE (ADMIN)
  galleryDelete: async (req, res) => {
    if (!(await verifyAdmin(req))) return res.status(401).json({ error: 'Unauthorized' });

    const { id } = req.body;
    if (!id) return res.status(400).json({ error: 'Missing id' });

    const rows = await sql(`DELETE FROM gallery WHERE id = $1 RETURNING id`, [id]);
    if (!rows.length)
      return res.status(404).json({ success: false, error: 'Gallery item not found' });

    return res.status(200).json({ success: true });
  }
};
async function messagesHandler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(200).end();

  // The workshop calls PUT (save moderation) and DELETE (delete message)
  // with no ?action= — the old api/messages.js ignored the method and
  // always ran 'list', so those buttons silently did nothing. Method
  // dispatch fixes that; ?action= still works for the old callers.
  let { action = 'list' } = req.query;
  if (req.method === 'PUT' && !req.query.action) action = 'update';
  if (req.method === 'DELETE' && !req.query.action) action = 'delete';

  try {
    if (actions[action]) {
      console.log(`🕯️ [NLBL Remembrance] Action: ${action}`);
      return await actions[action](req, res);
    }
    return res.status(400).json({ error: `Unknown action '${action}'` });
  } catch (err) {
    console.error('🕯️ [NLBL Remembrance] Error:', err);
    return res.status(500).json({ error: err.message });
  }
}

// ================= studio — studio exports (was api/studio.js) =================

let studioSchemaReadyPromise;

async function ensureStudioExportsSchema() {
  if (!studioSchemaReadyPromise) {
    studioSchemaReadyPromise = (async () => {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS studio_exports (
          id SERIAL PRIMARY KEY,
          type TEXT NOT NULL,
          title TEXT NOT NULL,
          payload JSONB NOT NULL,
          metadata JSONB DEFAULT '{}',
          created_at TIMESTAMPTZ DEFAULT NOW()
        )
      `);
      await pool.query(`ALTER TABLE studio_exports ADD COLUMN IF NOT EXISTS metadata JSONB DEFAULT '{}'`);
      await pool.query(`ALTER TABLE studio_exports ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT NOW()`);
    })();
  }
  return studioSchemaReadyPromise;
}

async function parseStudioBody(req) {
  if (req.body) {
    if (typeof req.body === 'string') {
      try {
        return JSON.parse(req.body);
      } catch {
        return {};
      }
    }
    return req.body;
  }

  const chunks = [];
  for await (const chunk of req) {
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
}
async function studioHandler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  try {
    await ensureStudioExportsSchema();

    if (req.method === 'GET') {
      if (!(await verifyAdmin(req))) {
        return res.status(401).json({ success: false, error: 'Authentication required' });
      }

      const result = await pool.query('SELECT * FROM studio_exports ORDER BY created_at DESC');
      return res.status(200).json({ success: true, exports: result.rows });
    }

    if (req.method === 'POST') {
      if (!(await verifyAdmin(req))) {
        return res.status(401).json({ success: false, error: 'Authentication required' });
      }

      const body = await parseStudioBody(req);
      const { type, title, payload, metadata = {} } = body;

      if (!type || !title || !payload) {
        return res.status(400).json({ success: false, error: 'type, title, and payload are required.' });
      }

      const result = await pool.query(
        `INSERT INTO studio_exports (type, title, payload, metadata) VALUES ($1, $2, $3, $4) RETURNING *`,
        [type, title, payload, metadata]
      );

      return res.status(201).json({ success: true, export: result.rows[0] });
    }

    return res.status(405).json({ success: false, error: 'Method not allowed.' });
  } catch (err) {
    console.error('Studio API Error:', err);
    return res.status(500).json({ success: false, error: err.message });
  }
}

// ================= logs — optimization/routine/audit logs (was api/logs.js) =================
// api/logs.js - Unified System Logs Endpoint (Cosmic NLBL Theme)
// Actions: optimization, routine, audit
async function logsHandler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });

  // Auth
  if (!(await verifyAdmin(req))) return res.status(401).json({ error: 'Authentication required' });

  const { action, limit } = req.query;
  const limitVal = parseInt(limit) || 10;

  try {
    await ensureProductsSchema(pool);

    if (action === 'optimization') {
      const result = await pool.query(
        `SELECT decision_type, severity, reason, action, created_at
         FROM optimization_logs
         ORDER BY created_at DESC
         LIMIT $1`,
        [limitVal]
      );
      console.log(`🌌 [NLBL Logs] Optimization: ${result.rows.length} entries`);
      return res.status(200).json({ logs: result.rows });
    }

    if (action === 'routine') {
      const result = await pool.query(
        `SELECT id, routine_type, created_at,
                duration_ms, slowest_step, auto_fixes,
                LEFT(report, 600) as report_preview
         FROM routine_logs
         ORDER BY created_at DESC
         LIMIT $1`,
        [limitVal]
      );

      // Check for recent failures and alert to Discord
      const failures = result.rows.filter(r => r.auto_fixes > 0 || r.duration_ms > 30000);
      if (failures.length > 0) {
        await sendDiscordAlert('warning', 'Routine Logs Report — Issues Detected', [
          { name: 'Routines Reviewed', value: String(result.rows.length), inline: true },
          { name: 'Issues Found', value: String(failures.length), inline: true },
          { name: 'Most Recent', value: failures[0].routine_type, inline: true }
        ], `Recent routine runs show ${failures.length} issue(s) with auto-fixes or slow steps. Review logs.`);
      }

      console.log(`🌌 [NLBL Logs] Routine: ${result.rows.length} entries`);
      return res.status(200).json({ logs: result.rows });
    }

    if (action === 'audit') {
      const result = await pool.query(
        `SELECT report, created_at
         FROM routine_logs
         WHERE report LIKE '%endpoints:%'
         ORDER BY created_at DESC
         LIMIT 1`
      );
      if (!result.rows.length) {
        return res.status(200).json({ message: 'No audit logs found', endpoints: {} });
      }

      const report = result.rows[0].report;
      const endpoints = {};
      const endpointLines = report.split('\n').filter(l =>
        l.includes('shop:') || l.includes('printify-status:') ||
        l.includes('products-list:') || l.includes('messages:') || l.includes('orders:')
      );
      endpointLines.forEach(line => {
        const match = line.match(/(\w+):\s*(OK|ERROR \d+|FAIL:[^,]+),\s*(\d+)ms/);
        if (match) {
          endpoints[match[1]] = { status: match[2], latency: parseInt(match[3]) };
        }
      });

      const failures = Object.entries(endpoints).filter(([k, v]) => v.status !== 'OK');
      if (failures.length > 0) {
        await sendDiscordAlert('warning', 'Audit Endpoint Failures',
          failures.map(([k, v]) => ({ name: k, value: `${v.status} (${v.latency}ms)`, inline: true })),
          `Endpoint health check found ${failures.length} failing endpoints.`
        );
      }

      console.log(`🌌 [NLBL Logs] Audit: ${Object.keys(endpoints).length} endpoints checked`);
      return res.status(200).json({ endpoints, last_run: result.rows[0].created_at });
    }

    return res.status(400).json({
      error: 'Specify action=optimization|routine|audit',
      availableActions: ['optimization', 'routine', 'audit']
    });
  } catch (err) {
    console.error('🌌 [NLBL Logs] Error:', err);
    
    await sendDiscordAlert('error', 'Logs Endpoint Failure', [
      { name: 'Action', value: action || 'none', inline: true },
      { name: 'Error', value: err.message.slice(0,200), inline: false }
    ], `Failed to fetch logs. Database or schema may have issues.`);
    
    return res.status(500).json({ error: err.message });
  }
}

// ================= lil-mystic-client — serves src/private/lil-mystic.js (was api/lil-mystic-client.js) =================
async function lilMysticClientHandler(req, res) {
  try {
    const workshopPrivate = (process.env.WORKSHOP_PRIVATE || 'true') === 'true';
    // Deny if private mode disabled
    if (!workshopPrivate) {
      return res.status(404).end();
    }

    if (!(await verifyAdmin(req))) {
      await auditLog(req, 'unknown', 'lil-mystic-client.forbidden', {}).catch(()=>{});
      return res.status(403).json({ error: 'Forbidden' });
    }

    const filePath = path.join(process.cwd(), 'src', 'private', 'lil-mystic.js');
    if (!fs.existsSync(filePath)) {
      return res.status(500).json({ error: 'Lil Mystic client bundle not found.' });
    }

    const content = fs.readFileSync(filePath, 'utf8');
    res.setHeader('Content-Type', 'application/javascript');
    res.setHeader('Cache-Control', 'no-store');
    await auditLog(req, (await verifyAdmin(req) ? 'admin' : 'unknown'), 'lil-mystic-client.serve', { size: String(content.length) }).catch(()=>{});
    return res.status(200).send(content);
  } catch (err) {
    console.error('Lil Mystic client serve error:', err);
    return res.status(500).json({ error: 'Server error' });
  }
}

// ================= run-routine — Vercel Cron endpoint, CRON_SECRET-gated (was api/run-routine.js) =================
// api/run-routine.js
// Vercel Cron endpoint — triggers scheduled routines on demand
async function runRoutineHandler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  // Auth for cron endpoint (Vercel sends secret in x-vercel-cron-secret)
  const secret = req.headers['x-vercel-cron-secret'] || req.headers['x-cron-secret'];
  if (secret !== process.env.CRON_SECRET) {
    return res.status(403).json({ error: 'Invalid cron secret' });
  }

  const { routine = 'hourly' } = req.body || {};

  try {
    let result;
    if (routine === 'nightly') {
      result = await runNightlyRoutine({ rotateFeatured: true });
    } else {
      result = await runHourlyRoutine();
    }

    return res.status(200).json({
      success: true,
      routine,
      summary: result.summary,
      timestamp: new Date().toISOString()
    });
  } catch (err) {
    console.error('Scheduled routine error:', err);
    return res.status(500).json({ error: err.message });
  }
}

// --- Router ---
const ROUTES = {
  'auth': authHandler,
  'agent': agentHandler,
  'autotuner': autoTunerHandler,
  'mass-products': massProductsHandler,
  'products': productsHandler,
  'messages': messagesHandler,
  'studio': studioHandler,
  'logs': logsHandler,
  'lil-mystic-client': lilMysticClientHandler,
  'run-routine': runRoutineHandler,
};

export default async function handler(req, res) {
  const route = req.query?.route;
  const fn = ROUTES[route];
  if (!fn) {
    return res.status(404).json({ error: `Unknown admin route '${route || ''}'. Available: ${Object.keys(ROUTES).join(', ')}` });
  }
  return fn(req, res);
}
