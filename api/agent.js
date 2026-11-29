// api/agent.js - Unified Lil Mystic Agent Core (intents + heartbeat + Discord alerts)
// POST actions: intent (chat), heartbeat
// GET actions: status, cost, health, resources
// Merged: agent + agent-heartbeat + resource-tracker endpoints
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
import { analyzeAndOptimize, getAutoTuningStatus, generatePredictions } from './auto-tuner.js';
import { getRoutineCostStats, getSystemHealthScore, getCurrentResourceUsage } from '../utils/resource-tracker.js';
import { sendDiscordAlert } from '../utils/discord-alerts.js';
import pool from '../src/utils/db.js';
import { ensureProductsSchema } from '../src/utils/products.js';
import { verifyAdmin } from '../src/utils/auth.js';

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
export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (req.method === 'OPTIONS') return res.status(200).end();

  const query = getQueryParams(req);
  if (req.method === 'GET' && query.action === 'heartbeat') {
    return res.status(200).json({
      success: true,
      status: 'ok',
      service: 'Lil Mystic Agent',
      timestamp: new Date().toISOString()
    });
  }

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
