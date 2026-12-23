/**
 * Backend Payment Handler
 * Handles PayPal Client ID requests and order logging/verification.
 */

import { neon } from '@neondatabase/serverless';

const PAYPAL_CLIENT_ID = process.env.PAYPAL_CLIENT_ID;
const PAYPAL_CLIENT_SECRET = process.env.PAYPAL_CLIENT_SECRET;
const PAYPAL_API_BASE = process.env.NODE_ENV === 'production'
  ? 'https://api-m.paypal.com'
  : 'https://api-m.sandbox.paypal.com';

// Lazy: the paypal-client-id action never touches the database, so a missing
// DATABASE_URL must not crash this whole module at import time — neon()
// throws ("No database connection string was provided") when given no
// connection string, which used to take the client-id endpoint down with it.
let sqlClient = null;
function getSql() {
  if (!sqlClient) sqlClient = neon(process.env.DATABASE_URL);
  return sqlClient;
}

// Stop-loss (2026-12-22): the order INSERT referenced columns
// (variant_id/payer_email/status/discount_code) that no migration ever
// created, so a missing column threw AFTER PayPal capture and Printify
// fulfillment was never reached — paid, nothing shipped. Lazily ensure the
// table/columns exist before inserting. Every statement is guarded: a
// schema hiccup must never strand a captured payment.
let ordersSchemaEnsured = false;
async function ensureOrdersSchema() {
  if (ordersSchemaEnsured) return;
  const sql = getSql();
  try {
    await sql`
      CREATE TABLE IF NOT EXISTS orders (
        id BIGSERIAL PRIMARY KEY,
        paypal_order_id TEXT,
        product_id TEXT,
        variant_id BIGINT,
        amount TEXT,
        status TEXT,
        payer_email TEXT,
        discount_code TEXT,
        printify_order_id TEXT,
        fulfillment_status TEXT,
        created_at TIMESTAMPTZ DEFAULT now()
      )`;
  } catch (e) { console.error('orders CREATE TABLE IF NOT EXISTS failed:', e.message); }
  const alters = [
    () => sql`ALTER TABLE orders ADD COLUMN IF NOT EXISTS variant_id BIGINT`,
    () => sql`ALTER TABLE orders ADD COLUMN IF NOT EXISTS payer_email TEXT`,
    () => sql`ALTER TABLE orders ADD COLUMN IF NOT EXISTS status TEXT`,
    () => sql`ALTER TABLE orders ADD COLUMN IF NOT EXISTS discount_code TEXT`,
    () => sql`ALTER TABLE orders ADD COLUMN IF NOT EXISTS printify_order_id TEXT`,
    () => sql`ALTER TABLE orders ADD COLUMN IF NOT EXISTS fulfillment_status TEXT`,
    () => sql`ALTER TABLE orders ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT now()`,
  ];
  for (const alter of alters) {
    try { await alter(); }
    catch (e) { console.error('orders ADD COLUMN failed:', e.message); }
  }
  // Unique index so a retried log-order call cannot double-insert (the
  // INSERT uses ON CONFLICT DO NOTHING). Guarded separately: pre-existing
  // duplicate paypal_order_id rows would make index creation fail, and
  // that must not break checkout.
  try {
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS orders_paypal_order_id_uidx ON orders (paypal_order_id)`;
  } catch (e) { console.warn('orders unique index not created (duplicates?):', e.message); }
  ordersSchemaEnsured = true;
}

// Real PayPal REST credentials are ~80 characters. The stored client ID was
// once a truncated copy ending in "..." (24 chars) — the endpoint returned
// it with HTTP 200, the shop loaded the PayPal SDK with it, PayPal answered
// HTTP 400 "Invalid query value for client-id", and the shop just showed
// "Unable to load PayPal checkout." with no clue why. Reject implausible
// values here so the failure is loud and actionable instead of silent.
function isPlausiblePayPalCredential(value) {
  return typeof value === 'string' && value.length >= 60 && !value.includes('...') && !/\s/.test(value);
}

async function getPayPalAccessToken() {
  const auth = Buffer.from(`${PAYPAL_CLIENT_ID}:${PAYPAL_CLIENT_SECRET}`).toString('base64');
  const response = await fetch(`${PAYPAL_API_BASE}/v1/oauth2/token`, {
    method: 'POST',
    body: 'grant_type=client_credentials',
    headers: {
      'Authorization': `Basic ${auth}`,
      'Content-Type': 'application/x-www-form-urlencoded'
    },
  });

  if (!response.ok) throw new Error('Could not fetch PayPal access token');
  const data = await response.json();
  return data.access_token;
}

async function verifyPayPalOrder(orderID) {
  const accessToken = await getPayPalAccessToken();
  const response = await fetch(`${PAYPAL_API_BASE}/v2/checkout/orders/${orderID}`, {
    headers: {
      'Authorization': `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    },
  });

  if (!response.ok) throw new Error('Order verification failed');
  return await response.json();
}

async function createPrintifyOrder(productID, variantID, paypalOrder) {
  const shopId = process.env.PRINTIFY_SHOP_ID;
  const apiKey = process.env.PRINTIFY_API_KEY;
  if (!shopId || !apiKey) {
    throw new Error('Printify is not configured (PRINTIFY_SHOP_ID / PRINTIFY_API_KEY) — order cannot be fulfilled');
  }

  // The old code read purchase_units[0].shipping.address with no null check,
  // but the PayPal button never asked for a shipping address — so after a
  // successful capture this threw and the payment was taken with no order
  // placed. The button now requests the address (GET_FROM_FILE), and this
  // guard fails loudly instead of charging without fulfilling.
  const unit = paypalOrder.purchase_units?.[0] || {};
  const shipping = unit.shipping;
  const address = shipping?.address;
  if (!address) {
    throw new Error('No shipping address on the PayPal order — cannot create the Printify order');
  }
  const fullName = shipping.name?.full_name
    || [paypalOrder.payer?.name?.given_name, paypalOrder.payer?.name?.surname].filter(Boolean).join(' ')
    || 'Customer';
  const nameParts = fullName.split(' ');

  const orderData = {
    external_id: paypalOrder.id,
    label: `Silent Spirits Order: ${paypalOrder.id}`,
    line_items: [{ product_id: productID, variant_id: variantID != null && variantID !== '' && Number.isFinite(Number(variantID)) ? Number(variantID) : variantID, quantity: 1 }],
    shipping_method: 1,
    send_shipping_notification: true,
    address_to: {
      first_name: nameParts[0],
      last_name: nameParts.slice(1).join(' ') || 'Customer',
      email: paypalOrder.payer?.email_address || '',
      phone: paypalOrder.payer?.phone?.phone_number?.national_number || '',
      country: address.country_code,
      region: address.admin_area_1,
      city: address.admin_area_2,
      address1: address.address_line_1,
      address2: address.address_line_2 || "",
      zip: address.postal_code
    }
  };

  return await fetch(`https://api.printify.com/v1/shops/${shopId}/orders.json`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`
    },
    body: JSON.stringify(orderData)
  });
}

// CRITICAL (2026-12-22): creating a Printify order via the API leaves it
// ON-HOLD — it does not enter production, print, or ship until
// send_to_production is called. The old flow created the order, told the
// buyer "fulfillment triggered", and the piece sat on-hold forever.
// This must run after order creation (the created order carries its
// calculated costs) and its response must be checked like creation's.
async function sendPrintifyOrderToProduction(printifyOrderId) {
  const shopId = process.env.PRINTIFY_SHOP_ID;
  const apiKey = process.env.PRINTIFY_API_KEY;
  if (!shopId || !apiKey) {
    throw new Error('Printify is not configured (PRINTIFY_SHOP_ID / PRINTIFY_API_KEY) — cannot send order to production');
  }
  if (!printifyOrderId) {
    throw new Error('No Printify order id — cannot send to production');
  }
  return await fetch(`https://api.printify.com/v1/shops/${shopId}/orders/${encodeURIComponent(printifyOrderId)}/send_to_production.json`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`
    },
    body: JSON.stringify({})
  });
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const { action, orderID, productID, variantID, amount, discountCode } = req.body;

  try {
    if (action === 'paypal-client-id') {
      // Previously this returned { clientId: undefined } when the env var was
      // unset, and the shop just showed "Unable to load PayPal checkout."
      // with no clue why. Fail loudly so the missing Vercel env var is obvious.
      if (!PAYPAL_CLIENT_ID) {
        return res.status(503).json({
          error: 'PayPal is not configured: PAYPAL_CLIENT_ID is missing in the Vercel environment variables.',
        });
      }
      if (!isPlausiblePayPalCredential(PAYPAL_CLIENT_ID)) {
        return res.status(503).json({
          error: 'PayPal is not configured correctly: the stored PAYPAL_CLIENT_ID looks incomplete (truncated). Paste the full Live client ID from developer.paypal.com into the Vercel environment variables and redeploy.',
        });
      }
      return res.status(200).json({ clientId: PAYPAL_CLIENT_ID });
    }

    if (action === 'paypal-log-order') {
      // No mock bypass: the old code returned { success: true } without
      // verifying anything whenever PayPal creds were missing (or the order
      // ID looked like a test mock). That would have marked unpaid orders as
      // successful. Real verification below; tests must use PayPal sandbox
      // credentials (see paypal-mock.spec.js — it needs updating).
      if (!PAYPAL_CLIENT_ID || !PAYPAL_CLIENT_SECRET) {
        return res.status(503).json({ success: false, error: 'PayPal is not configured: PAYPAL_CLIENT_ID / PAYPAL_CLIENT_SECRET are missing in the Vercel environment variables.' });
      }
      // Same class of bug as the truncated client ID above: a truncated
      // secret would fail at the PayPal token call with a generic 500.
      // Fail loudly here instead.
      if (!isPlausiblePayPalCredential(PAYPAL_CLIENT_ID) || !isPlausiblePayPalCredential(PAYPAL_CLIENT_SECRET)) {
        return res.status(503).json({ success: false, error: 'PayPal is not configured correctly: the stored PAYPAL_CLIENT_ID or PAYPAL_CLIENT_SECRET looks incomplete (truncated). Paste the full Live credentials from developer.paypal.com into the Vercel environment variables and redeploy.' });
      }

      // 1. Verify order details via PayPal REST API
      const paypalOrder = await verifyPayPalOrder(orderID);
      const capturedAmount = paypalOrder.purchase_units?.[0]?.amount?.value;
      const capturedCents = Math.round(Number(capturedAmount) * 100);

      // Discount codes: server-side allowlist only. FOUNDING10 = 10% off,
      // the Founding 100 first-order code. The expected amount is computed
      // from Printify's authoritative variant price, never the client's.
      const DISCOUNT_CODES = { FOUNDING10: 0.10 };
      const code = String(discountCode || '').trim().toUpperCase();
      const discountRate = DISCOUNT_CODES[code] || 0;
      // Stop-loss: an unknown code must NOT reject here — the money is
      // already captured. Treat it as no discount (expected = full price)
      // and let the amount check below decide. A stale/invalid code in
      // localStorage previously stranded paid orders at this line.
      if (code && !discountRate) {
        console.warn(`Unknown discount code "${code}" on captured order ${orderID}; treating as full price.`);
      }
      let expectedCents = null;
      try {
        const pRes = await fetch(`https://api.printify.com/v1/shops/${process.env.PRINTIFY_SHOP_ID}/products/${productID}.json`, {
          headers: { 'Authorization': `Bearer ${process.env.PRINTIFY_API_KEY}` },
        });
        if (pRes.ok) {
          const prod = await pRes.json();
          const variant = (prod.variants || []).find(v => String(v.id) === String(variantID))
            || (prod.variants || []).find(v => v.is_enabled);
          if (variant && Number.isFinite(Number(variant.price))) {
            expectedCents = Math.round(Number(variant.price) * (1 - discountRate));
          }
        }
      } catch (e) { console.warn('Printify price lookup failed:', e.message); }

      if (paypalOrder.status !== 'COMPLETED') {
        return res.status(400).json({ success: false, error: 'Payment verification failed or amount mismatch' });
      }
      // Stop-loss amount check: this runs AFTER capture, so reject only a
      // clear underpayment. 1-2c client/server rounding differences
      // (dollars*0.9 vs cents*0.9) and overpayments must fulfill, not
      // strand a paid buyer. A Printify price-lookup failure (including
      // for FOUNDING10) falls back to the client-stated amount with the
      // same underpayment-only rule instead of rejecting outright.
      const TOLERANCE_CENTS = 2;
      const referenceCents = expectedCents !== null
        ? expectedCents
        : Math.round(Number(amount) * 100);
      if (!Number.isFinite(capturedCents) || capturedCents <= 0
          || (Number.isFinite(referenceCents) && referenceCents > 0
              && capturedCents < referenceCents - TOLERANCE_CENTS)) {
        console.error(`Amount check failed for ${orderID}: captured=${capturedCents}c reference=${referenceCents}c expected=${expectedCents}c code=${code || 'none'}`);
        return res.status(400).json({ success: false, error: `Payment received but the amount could not be verified. Do NOT pay again — contact us with your PayPal order ID: ${orderID}` });
      }
      if (expectedCents === null) {
        console.warn(`Printify price lookup unavailable for ${orderID}; accepted captured ${capturedCents}c against client amount.`);
      }

      // 2. Log order to Neon. Schema is ensured first (see
      // ensureOrdersSchema). A DB failure here must NOT block fulfillment:
      // the buyer has paid, so log loudly and still place the Printify
      // order (its external_id is the PayPal order ID, so it stays
      // traceable even without the DB row).
      const variantIdValue = variantID != null && variantID !== '' && Number.isFinite(Number(variantID)) ? Number(variantID) : variantID;
      let alreadyFulfilledId = null;
      let existingPrintifyOrderId = null;
      try {
        await ensureOrdersSchema();
        const existing = await getSql()`
          SELECT printify_order_id, fulfillment_status FROM orders
          WHERE paypal_order_id = ${orderID} AND printify_order_id IS NOT NULL
          LIMIT 1`;
        if (existing.length) {
          existingPrintifyOrderId = existing[0].printify_order_id;
          // Only a SUBMITTED (sent-to-production) order counts as done.
          // A created-but-on-hold order must be retried through
          // send_to_production below, never reported as fulfilled.
          if (existing[0].fulfillment_status === 'submitted') {
            alreadyFulfilledId = existing[0].printify_order_id;
          }
        }
        await getSql()`
          INSERT INTO orders (paypal_order_id, product_id, variant_id, amount, status, payer_email, discount_code, fulfillment_status)
          VALUES (${orderID}, ${productID}, ${variantIdValue}, ${capturedAmount}, ${paypalOrder.status}, ${paypalOrder.payer?.email_address || ''}, ${discountRate ? code : null}, 'pending')
          ON CONFLICT DO NOTHING
        `;
      } catch (e) {
        console.error(`Order DB log failed for ${orderID} (continuing to fulfillment):`, e.message);
      }
      if (alreadyFulfilledId) {
        return res.status(200).json({ success: true, message: 'Payment verified and fulfillment already triggered.', printifyOrderId: alreadyFulfilledId });
      }

      // 3. Automate fulfillment with Printify — and CHECK every response.
      // Previously the fetch result was never inspected, so a Printify
      // rejection was swallowed and the buyer was told "success" with
      // nothing ever shipped. Creation alone is also not enough: an
      // API-created order sits ON-HOLD until send_to_production, so that
      // call (after creation + its cost calculation) is part of success.
      let printifyOrderId = existingPrintifyOrderId;
      try {
        if (!printifyOrderId) {
          const printifyRes = await createPrintifyOrder(productID, variantIdValue, paypalOrder);
          const printifyBody = await printifyRes.text();
          if (!printifyRes.ok) {
            throw new Error(`Printify order creation failed: HTTP ${printifyRes.status} ${printifyBody.slice(0, 500)}`);
          }
          let created = null;
          try { created = JSON.parse(printifyBody); } catch (e) { /* non-JSON 2xx */ }
          printifyOrderId = created?.id || null;
          if (!printifyOrderId) {
            throw new Error(`Printify order creation returned no order id: ${printifyBody.slice(0, 500)}`);
          }
          // Persist the id BEFORE sending to production: if the send
          // fails, the on-hold order stays traceable/retryable instead
          // of becoming an orphan nobody can find.
          try {
            await getSql()`
              UPDATE orders
              SET fulfillment_status = 'created', printify_order_id = ${printifyOrderId}
              WHERE paypal_order_id = ${orderID}`;
          } catch (e) { console.error(`Could not store created Printify order id for ${orderID}:`, e.message); }
        }
        const sendRes = await sendPrintifyOrderToProduction(printifyOrderId);
        const sendBody = await sendRes.text();
        if (!sendRes.ok) {
          throw new Error(`Printify send_to_production failed for order ${printifyOrderId}: HTTP ${sendRes.status} ${sendBody.slice(0, 500)}`);
        }
      } catch (e) {
        console.error(`Fulfillment failed for paid order ${orderID}:`, e.message);
        try {
          await getSql()`
            UPDATE orders
            SET fulfillment_status = 'failed', printify_order_id = ${printifyOrderId}
            WHERE paypal_order_id = ${orderID}`;
        } catch (dbErr) { console.error('Could not mark fulfillment failed:', dbErr.message); }
        return res.status(502).json({
          success: false,
          orderID,
          printifyOrderId,
          error: `Payment received — do NOT pay again. We hit a fulfillment problem and will make it right; contact us with your PayPal order ID: ${orderID}`,
        });
      }
      try {
        await getSql()`
          UPDATE orders
          SET fulfillment_status = 'submitted', printify_order_id = ${printifyOrderId}
          WHERE paypal_order_id = ${orderID}`;
      } catch (e) { console.error(`Could not store Printify order id for ${orderID}:`, e.message); }

      return res.status(200).json({ success: true, message: 'Payment verified and fulfillment triggered.', printifyOrderId });
    }


    return res.status(400).json({ error: 'Invalid action' });

  } catch (error) {
    console.error('Payment API Error:', error);
    return res.status(500).json({ 
      success: false, 
      error: 'Internal server error processing payment.' 
    });
  }
}