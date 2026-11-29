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
import { verifyAdmin } from '../src/utils/auth.js';
import pool from '../src/utils/db.js';
import { ensureProductsSchema } from '../src/utils/products.js';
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
  previewMassSync,
} from '../src/mass-products.js';

function parseBody(req) {
  let body = req.body || {};
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { body = {}; }
  }
  return body;
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (req.method === 'OPTIONS') return res.status(200).end();

  if (!(await verifyAdmin(req))) {
    return res.status(401).json({ error: 'Authentication required' });
  }

  try {
    if (req.method === 'GET') {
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
        steps: ['plan', 'drafts', 'sync', 'redesign-plan', 'redesign-drafts', 'verify'],
        note: 'plan = dry-run preview (read-only). drafts = create drafts in the workshop (needs confirm:true). sync = push drafts to Printify + publish (needs confirm:true). redesign-plan = dry-run preview of remaking existing products with new artwork. redesign-drafts = draft the remakes (needs confirm:true). verify = re-check synced products against their drafts (read-only).',
      });
    }

    if (req.method !== 'POST') {
      return res.status(405).json({ error: 'Method not allowed' });
    }

    const body = parseBody(req);
    const step = String(body.step || 'plan').toLowerCase();
    if (!['plan', 'drafts', 'sync', 'redesign-plan', 'redesign-drafts', 'verify'].includes(step)) {
      return res.status(400).json({ error: `Unknown step '${step}'. Use 'plan', 'drafts', 'sync', 'redesign-plan', 'redesign-drafts', or 'verify'.` });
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
