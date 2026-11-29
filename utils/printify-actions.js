// utils/printify-actions.js - shared Printify action helper for serverless modules.

const PRINTIFY_BASE = 'https://api.printify.com/v1';

function getPrintifyConfig() {
  return {
    apiKey: process.env.PRINTIFY_API_KEY,
    shopId: process.env.PRINTIFY_SHOP_ID,
  };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function printifyFetch(endpoint, method = 'GET', body = null) {
  const { apiKey } = getPrintifyConfig();
  if (!apiKey) throw new Error('PRINTIFY_API_KEY not set');

  const opts = {
    method,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
  };
  if (body) opts.body = JSON.stringify(body);

  // Printify limits: 600 req/min global, 100/min on catalog endpoints,
  // 200 publishes per 30 minutes. A 429 (or a transient 5xx on a GET) is
  // retried with exponential backoff instead of failing the whole run.
  // Non-GET 5xx responses are NOT retried: the write may have landed and
  // retrying it could create a duplicate product.
  let attempt = 0;
  for (;;) {
    const resp = await fetch(`${PRINTIFY_BASE}/${endpoint}`, opts);
    if (resp.ok) return resp.json();
    const retryable =
      resp.status === 429 ||
      (method === 'GET' && [502, 503, 504].includes(resp.status));
    if (retryable && attempt < 3) {
      attempt += 1;
      const retryAfter = Number(resp.headers?.get?.('Retry-After'));
      const delay =
        Number.isFinite(retryAfter) && retryAfter >= 0
          ? retryAfter * 1000
          : 1000 * 2 ** (attempt - 1);
      await sleep(delay);
      continue;
    }
    const errText = await resp.text();
    throw new Error(`Printify API ${resp.status}: ${errText}`);
  }
}

function classifyProduct(title = '') {
  const t = title.toLowerCase();
  // Age segments — a youth/kids/toddler/baby garment is priced as its own
  // segment, not as an adult tee/hoodie. Same table as api/shop.js.
  if (t.includes('bodysuit') || t.includes('onesie')) return { type: 'bodysuit', basePrice: 1999 };
  if ((t.includes('youth') || t.includes('kids') || t.includes('toddler') || t.includes('infant') || t.includes('baby')) && (t.includes('hoodie') || t.includes('sweatshirt'))) {
    if (t.includes('youth')) return { type: 'youth-hoodie', basePrice: 3999 };
    if (t.includes('kids')) return { type: 'kids-hoodie', basePrice: 3999 };
    if (t.includes('toddler')) return { type: 'toddler-hoodie', basePrice: 3499 };
    return { type: 'baby-hoodie', basePrice: 3499 };
  }
  if (t.includes('youth')) return { type: 'youth-tee', basePrice: 2999 };
  if (t.includes('kids')) return { type: 'kids-tee', basePrice: 2499 };
  if (t.includes('toddler')) return { type: 'toddler-tee', basePrice: 2499 };
  if (t.includes('infant') || t.includes('baby')) return { type: 'baby-tee', basePrice: 2499 };
  if (t.includes('hoodie') || t.includes('sweatpant')) return { type: 'hoodie', basePrice: 4999 };
  if (t.includes('jogger') || t.includes('pants')) return { type: 'jogger', basePrice: 4499 };
  if (t.includes('jacket') || t.includes('windbreaker')) return { type: 'jacket', basePrice: 5499 };
  if (t.includes('tank')) return { type: 'tank', basePrice: 2999 };
  if (t.includes('crop')) return { type: 'crop-top', basePrice: 3299 };
  if (t.includes('dress')) return { type: 'dress', basePrice: 4499 };
  if (t.includes('skirt')) return { type: 'skirt', basePrice: 3999 };
  if (t.includes('hat') || t.includes('cap') || t.includes('beanie')) return { type: 'hat', basePrice: 2499 };
  if (t.includes('bag') || t.includes('tote') || t.includes('backpack')) return { type: 'bag', basePrice: 2999 };
  if (t.includes('mug') || t.includes('cup')) return { type: 'mug', basePrice: 1999 };
  if (t.includes('poster') || t.includes('print') || t.includes('canvas')) return { type: 'wall-art', basePrice: 2999 };
  if (t.includes('sticker')) return { type: 'sticker', basePrice: 499 };
  if (t.includes('phone') || t.includes('case')) return { type: 'phone-case', basePrice: 1999 };
  return { type: 'tee', basePrice: 3499 };
}

export default async function printify(action = 'status', options = {}) {
  const { apiKey, shopId } = getPrintifyConfig();

  switch (action) {
    case 'status': {
      let shop = null;
      if (apiKey) {
        try {
          const shops = await printifyFetch('shops.json');
          shop = shops.find((s) => String(s.id) === String(shopId)) || shops[0] || null;
        } catch (err) {
          shop = { error: err.message };
        }
      }
      return {
        status: apiKey && shopId ? 'connected' : 'not_configured',
        hasApiKey: !!apiKey,
        hasShopId: !!shopId,
        shop,
        timestamp: new Date().toISOString(),
      };
    }

    case 'blueprints':
      return printifyFetch('catalog/blueprints.json');

    case 'blueprint-details':
      return printifyFetch(`catalog/blueprints/${options.blueprintId}/print_providers.json`);

    case 'variants':
      return printifyFetch(
        `catalog/blueprints/${options.blueprintId}/print_providers/${options.providerId}/variants.json`
      );

    case 'create':
      if (!shopId) throw new Error('PRINTIFY_SHOP_ID not set');
      return printifyFetch(`shops/${shopId}/products.json`, 'POST', options.productData);

    case 'get': {
      // Full product detail (blueprint, provider, variants, print_areas,
      // visibility) — used by the redesign flow to decide update vs recreate
      // and by the parity check after a sync.
      if (!shopId) throw new Error('PRINTIFY_SHOP_ID not set');
      if (!options.productId) throw new Error('get needs options.productId');
      return printifyFetch(`shops/${shopId}/products/${options.productId}.json`);
    }

    case 'update': {
      // PUT /v1/shops/{id}/products/{product_id}.json — updates title,
      // description, tags, variants (price, is_enabled), print_areas and
      // visible in place. It does NOT change blueprint_id or
      // print_provider_id: a redesign that changes the product type must
      // recreate instead (see src/mass-products.js).
      if (!shopId) throw new Error('PRINTIFY_SHOP_ID not set');
      if (!options.productId) throw new Error('update needs options.productId');
      if (!options.productData) throw new Error('update needs options.productData');
      return printifyFetch(`shops/${shopId}/products/${options.productId}.json`, 'PUT', options.productData);
    }

    case 'unpublish': {
      // Takes a product off the sales channels. Used after a redesign
      // recreate so the old version is not left live alongside the new one.
      if (!shopId) throw new Error('PRINTIFY_SHOP_ID not set');
      if (!options.productId) throw new Error('unpublish needs options.productId');
      return printifyFetch(`shops/${shopId}/products/${options.productId}/unpublish.json`, 'POST', {});
    }

    case 'upload': {
      // POST /v1/uploads/images.json accepts EITHER a public URL or
      // base64-encoded contents (Printify API docs). URL is preferred:
      // the design is already hosted (workshop upload -> Vercel Blob).
      const body = { file_name: options.fileName || 'design.png' };
      if (options.url) body.url = options.url;
      else if (options.contents) body.contents = options.contents;
      else throw new Error('upload needs options.url or options.contents');
      return printifyFetch('uploads/images.json', 'POST', body);
    }

    case 'publish': {
      // Publish a created (draft) product to the sales channels.
      // Mirrors scripts/printify_product_uploader.py on main.
      if (!shopId) throw new Error('PRINTIFY_SHOP_ID not set');
      if (!options.productId) throw new Error('publish needs options.productId');
      return printifyFetch(`shops/${shopId}/products/${options.productId}/publish.json`, 'POST', {
        title: true,
        description: true,
        images: true,
        variants: true,
        tags: true,
        keyFeatures: true,
        shipping_template: true,
      });
    }

    case 'list':
    case 'adminList': {
      if (!shopId) throw new Error('PRINTIFY_SHOP_ID not set');
      const limit = Math.max(1, Math.min(100, parseInt(options.limit, 10) || 100));
      return printifyFetch(`shops/${shopId}/products.json?limit=${limit}`);
    }

    case 'catalog': {
      if (!shopId) throw new Error('PRINTIFY_SHOP_ID not set');
      const products = await printifyFetch(`shops/${shopId}/products.json`);
      const items = products.data || products || [];
      const catalog = items.map((p) => {
        const { type, basePrice } = classifyProduct(p.title);
        const images = (p.images || []).map((img) => img.src);
        return {
          id: p.id,
          title: p.title,
          description: p.description || '',
          category: type,
          price: (basePrice / 100).toFixed(2),
          priceCents: basePrice,
          image: images[0] || null,
          images,
          tags: p.tags || [],
          inStock: true,
        };
      });
      return { catalog };
    }

    case 'sync':
    case 'import': {
      if (!shopId) throw new Error('PRINTIFY_SHOP_ID not set');
      const products = await printifyFetch(`shops/${shopId}/products.json`);
      const items = products.data || products || [];
      return {
        imported: items.length,
        total: items.length,
        results: items.map((p) => ({ id: p.id, title: p.title, ...classifyProduct(p.title) })),
      };
    }

    default:
      throw new Error(`Unknown Printify action: ${action}`);
  }
}
