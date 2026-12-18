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
    line_items: [{ product_id: productID, variant_id: variantID, quantity: 1 }],
    shipping_method: 1,
    send_shipping_notification: true,
    address_to: {
      first_name: nameParts[0],
      last_name: nameParts.slice(1).join(' ') || 'Customer',
      email: paypalOrder.payer?.email_address || '',
      phone: "",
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
      if (code && !discountRate) {
        return res.status(400).json({ success: false, error: 'That discount code is not valid.' });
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
      if (expectedCents !== null) {
        // Authoritative check (also closes the old client-amount tamper hole
        // whenever Printify can price the variant).
        if (capturedCents !== expectedCents) {
          return res.status(400).json({ success: false, error: 'Payment verification failed or amount mismatch' });
        }
      } else if (discountRate) {
        // A discount we cannot price-verify is never honored blind.
        return res.status(400).json({ success: false, error: 'Could not verify the discount for this item. Please contact us and we will make it right.' });
      } else if (capturedCents !== Math.round(Number(amount) * 100)) {
        return res.status(400).json({ success: false, error: 'Payment verification failed or amount mismatch' });
      }

      // 2. Log order to Neon Database (discount_code column added lazily)
      try {
        await getSql()`ALTER TABLE orders ADD COLUMN IF NOT EXISTS discount_code TEXT`;
        await getSql()`
          INSERT INTO orders (paypal_order_id, product_id, variant_id, amount, status, payer_email, discount_code)
          VALUES (${orderID}, ${productID}, ${variantID}, ${capturedAmount}, ${paypalOrder.status}, ${paypalOrder.payer?.email_address || ''}, ${code || null})
        `;
      } catch (e) {
        await getSql()`
          INSERT INTO orders (paypal_order_id, product_id, variant_id, amount, status, payer_email)
          VALUES (${orderID}, ${productID}, ${variantID}, ${capturedAmount}, ${paypalOrder.status}, ${paypalOrder.payer?.email_address || ''})
        `;
      }

      // 3. Automate fulfillment with Printify
      await createPrintifyOrder(productID, variantID, paypalOrder);

      return res.status(200).json({ success: true, message: 'Payment verified and fulfillment triggered.' });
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