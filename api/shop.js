// api/shop.js - Unified shop: public catalog + admin product management + Printify sync
import pool from '../src/utils/db.js';
import fs from 'fs/promises';
import path from 'path';
import { sendDiscordAlert } from '../utils/discord-alerts.js';
import { verifyAdmin } from '../src/utils/auth.js';
import { ensureProductsSchema, mapProductRow, pickIncomingImageUrl } from '../src/utils/products.js';
import { ensureAnalyticsSchema } from '../src/utils/analytics.js';
import { createHash } from 'crypto';
import { loadLogos } from '../utils/logo-loader.js';

const CACHE_FLAG_PATH = path.join(process.cwd(), '.cache-mode-enabled');
const CACHE_FILE_PATH = path.join(process.cwd(), 'shop-catalog-cache.json');

async function isCacheEnabled() {
  try { await fs.access(CACHE_FLAG_PATH); return true; } catch { return false; }
}
async function saveCatalogCache(catalog) {
  try { await fs.writeFile(CACHE_FILE_PATH, JSON.stringify({ version: 2, catalog, cached_at: new Date().toISOString() })); } catch (err) { console.error('Cache save failed:', err.message); }
}
async function loadCatalogCache() {
  try { const data = JSON.parse(await fs.readFile(CACHE_FILE_PATH, 'utf-8')); return data.version === 2 ? (data.catalog || []) : null; } catch { return null; }
}

async function loadLocalCatalog() {
  const raw = await fs.readFile(path.join(process.cwd(), 'shop-products.json'), 'utf-8');
  const items = JSON.parse(raw);
  return items.filter(p => p.active !== false).map(p => ({
    id: String(p.id),
    title: p.title || p.name,
    description: p.description || '',
    category: p.category || 'Shop',
    price: Number(p.price || 0).toFixed(2),
    priceCents: Math.round(Number(p.price || 0) * 100),
    image: p.image_url || p.image || null,
    images: [p.image_url || p.image].filter(Boolean),
    tags: p.tags || [],
    inStock: true,
    featured: !!p.featured,
    localPrice: null,
    displayPrice: Number(p.price || 0).toFixed(2),
  }));
}

// Classifies a Printify product from its title and tags. Everything that
// doesn't match a keyword used to fall through to 'tee' — which is why
// candles, bikinis and blankets were all labelled "tee" in the shop.
// NOTE: order matters — 'sweatpant' must hit the jogger branch before the
// hoodie branch (the old code matched hoodie first, so joggers were hoodies).
// Exported: the mass-products tool reuses these exact base prices so the
// shop and the bulk creator never disagree on what a product costs.
export function classifyProduct(title, tags = []) {
  const t = `${title || ''} ${(Array.isArray(tags) ? tags : []).join(' ')}`.toLowerCase();
  // Title-first product-type rules (Dec 18 QA): tags alone mislabelled
  // pet beds, aprons, necklaces, pillows etc. as 'tee' (the fallback),
  // skirts as 'dress' (tag "Skirts & Dresses") and a tote as 'hat'.
  // The title names the actual blueprint, so it wins for these types.
  const titleLc = String(title || '').toLowerCase();
  const titleHas = (...words) => words.some((w) => titleLc.includes(w));
  if (titleHas('jewelry box','jewellery box','ring box')) return { type: 'jewelry', basePrice: 4999 };
  if (titleHas('magnet')) return { type: 'accessories', basePrice: 999 };
  if (titleHas('earring','charm') || /\bring\b/.test(titleLc)) return { type: 'jewelry', basePrice: 2999 };
  if (titleHas('keychain', 'keyring')) return { type: 'keychain', basePrice: 1499 };
  if (titleHas('necklace', 'pendant', 'bracelet', 'bangle', 'cufflink', 'anklet', 'signet ring', 'medallion', 'circle charm')) return { type: 'jewelry', basePrice: 2999 };
  if (titleHas('pet bed', 'pet bandana', 'pet tag', 'pet bowl', 'bandana')) return { type: 'pet', basePrice: 2499 };
  if (titleHas('pillow')) return { type: 'pillow', basePrice: 2999 };
  if (titleHas('apron', 'cutting board', 'pint glass', 'whiskey glass')) return { type: 'kitchen', basePrice: 2499 };
  if (titleHas('car seat', 'car mats', 'license plate')) return { type: 'car', basePrice: 3999 };
  if (titleHas('tapestry', 'wall clock', 'wall calendar', 'flag')) return { type: 'wall-art', basePrice: 2999 };
  if (titleHas('journal', 'notebook', 'postcard', 'playing cards', 'wrapping paper', 'jigsaw puzzle')) return { type: 'stationery', basePrice: 1999 };
  if (titleHas('passport', 'wallet', 'luggage tag')) return { type: 'wallet', basePrice: 2199 };
  if (titleHas('shower curtain', 'window curtain', 'duvet', 'comforter', 'bath mat', 'doormat', 'area rug', 'hand towel', 'beach towel')) return { type: 'home-decor', basePrice: 3499 };
  if (titleHas('mouse pad', 'laptop sleeve', 'umbrella', 'scarf', 'neck gaiter', 'arm sleeve', 'watch band', 'pin buttons', 'magnets', 'ornament', 'coaster', 'accessory pouch', 'yoga mat')) return { type: 'accessories', basePrice: 1999 };
  if (titleHas('skirt')) return { type: 'skirt', basePrice: 3999 };
  if (titleHas('insulated bottle', 'water bottle')) return { type: 'mug', basePrice: 2999 };
  if (titleHas('tote')) return { type: 'bag', basePrice: 2999 };
  if (titleHas('snapback')) return { type: 'hat', basePrice: 2999 };
  if (titleHas('swim trunks')) return { type: 'swimwear', basePrice: 3999 };
  if (/\bsweats\b/.test(titleLc)) return { type: 'jogger', basePrice: 4499 };
  if (t.includes('legging') || t.includes('lounge pant') || t.includes('yoga pant')) return { type: 'leggings', basePrice: 3499 };
  // New categories (Dec 2026). Order matters here too: pajama and shorts
  // must hit BEFORE the jogger branch — "Men's Jogger Shorts" contains
  // 'jogger', and "Women's Short Pajama Set" contains 'short'. Prices are
  // set from Printify's public "from" costs (Dec 1, 2026) at 40%+ margin:
  // shorts $48.99 (cost $28.71), pajama pants $54.99 (cost $32.81). The
  // 'short' branch excludes short-sleeve garments so tees and bodysuits
  // never land here. Confirm the margin against the live provider cost at
  // plan time — the tool picks the first US provider, not the cheapest.
  if (t.includes('pajama')) return { type: 'pajama-pants', basePrice: 5499 };
  if (t.includes('sweat') && t.includes('short')) return { type: 'shorts', basePrice: 3999 };
  if (t.includes('short') && !t.includes('sleeve') && !t.includes('tee') && !t.includes('bodysuit') && !t.includes('onesie')) return { type: 'shorts', basePrice: 4899 };
  if (t.includes('jogger') || t.includes('sweatpant') || t.includes('track pant')) return { type: 'jogger', basePrice: 4499 };
  // New-category prices sit BEFORE the age branches: a youth garment
  // in a new category (e.g. Youth Removable-Strap Sandals) must price as
  // footwear, not as a youth tee.
  // Socks: cushioned/crew socks cost more ($11.37) than plain sublimation
  // socks ($7.39) — $18.99 and $12.99 both clear 40% margin on those costs.
  if (t.includes('sock')) {
    if (t.includes('cushioned') || t.includes('crew')) return { type: 'socks', basePrice: 1899 };
    return { type: 'socks', basePrice: 1299 };
  }
  // Underwear: only two blueprints exist (Men's Boxer Briefs, Women's
  // Briefs, both AOP). $27.99 assumes ~$16.50 cost — confirm at plan time.
  if (t.includes('boxer') || t.includes('brief')) return { type: 'underwear', basePrice: 2799 };
  // Bras: 'bra' as a word only — 'bracelet' and 'brain' contain 'bra' as a
  // substring and must never match. $32.99 assumes ~$19 cost — confirm.
  if ((t.includes('sports bra') || /\bbra\b/.test(t)) && !t.includes('bracelet') && !t.includes('brain')) return { type: 'sports-bra', basePrice: 3299 };
  // Footwear, priced per style from Printify's public "from" costs
  // (Dec 1, 2026), each at 40%+ margin. The old flat $29.99 would have
  // LOST money on sneakers (classic sneakers cost $42.69).
  if (t.includes('classic') && t.includes('sneaker')) return { type: 'footwear', basePrice: 7199 };
  if (t.includes('mesh') && t.includes('sneaker')) return { type: 'footwear', basePrice: 6299 };
  if (t.includes('boot')) return { type: 'footwear', basePrice: 6299 };
  if (t.includes('high') && t.includes('sneaker')) return { type: 'footwear', basePrice: 5499 };
  if (t.includes('low') && t.includes('leather') && t.includes('sneaker')) return { type: 'footwear', basePrice: 3299 };
  if (t.includes('low') && t.includes('sneaker')) return { type: 'footwear', basePrice: 5099 };
  if (t.includes('sneaker')) return { type: 'footwear', basePrice: 7199 };
  if (t.includes('removable-strap') && t.includes('sandal')) return { type: 'footwear', basePrice: 6199 };
  if (t.includes('slide')) return { type: 'footwear', basePrice: 4199 };
  if (t.includes('sandal')) return { type: 'footwear', basePrice: 6199 };
  if (t.includes('flip') && t.includes('flop')) return { type: 'footwear', basePrice: 2099 };
  if (t.includes('slipper')) return { type: 'footwear', basePrice: 1699 };
  if (t.includes('eva')) return { type: 'footwear', basePrice: 2199 };
  if (t.includes('clog')) return { type: 'footwear', basePrice: 2199 };
  if (t.includes('shoe')) return { type: 'footwear', basePrice: 5499 };
  // Age segments — a youth/kids/toddler/baby garment is priced as its own
  // segment, not as an adult tee/hoodie. (Same table the bulk tool uses.)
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
  if (t.includes('hoodie') || t.includes('sweatshirt')) return { type: 'hoodie', basePrice: 4999 };
  if (t.includes('jacket') || t.includes('windbreaker')) return { type: 'jacket', basePrice: 5499 };
  if (t.includes('swimsuit') || t.includes('swimwear') || t.includes('bikini')) return { type: 'swimwear', basePrice: 3999 };
  if (t.includes('jersey')) return { type: 'jersey', basePrice: 3999 };
  if (t.includes('candle')) return { type: 'candle', basePrice: 1999 };
  if (t.includes('blanket') || t.includes('throw')) return { type: 'blanket', basePrice: 3499 };
  if (t.includes('tank')) return { type: 'tank', basePrice: 2999 };
  if (t.includes('crop')) return { type: 'crop-top', basePrice: 3299 };
  if (t.includes('dress')) return { type: 'dress', basePrice: 4499 };
  if (t.includes('skirt')) return { type: 'skirt', basePrice: 3999 };
  if (t.includes('hat') || t.includes('cap') || t.includes('beanie')) return { type: 'hat', basePrice: 2499 };
  if (t.includes('bag') || t.includes('tote') || t.includes('backpack')) return { type: 'bag', basePrice: 2999 };
  if (t.includes('tumbler') || t.includes('mug') || t.includes('cup')) return { type: 'mug', basePrice: 1999 };
  if (t.includes('poster') || t.includes('canvas')) return { type: 'wall-art', basePrice: 2999 };
  if (t.includes('sticker')) return { type: 'sticker', basePrice: 499 };
  if (t.includes('phone') || t.includes('case')) return { type: 'phone-case', basePrice: 1999 };
  return { type: 'tee', basePrice: 3499 };
}

// Fetch ALL products from the shop, paginating through every page.
// Printify's products.json endpoint is paginated (default limit 10) — without this we only get page 1.
// Pages are fetched in parallel after page 1: the old code fetched them
// one at a time (~8 sequential round-trips, ~20-30s for 353 products),
// which is why the shop sat on "Loading the vault…" so long.
async function fetchAllShopProducts() {
  const limit = 50; // Printify max is 50
  const first = await printifyFetch(`shops/${process.env.PRINTIFY_SHOP_ID}/products.json?limit=${limit}&page=1`);
  const firstItems = first.data || first || [];
  const all = [...firstItems];
  if (!firstItems.length || firstItems.length < limit) {
    console.log(`🌌 [NLBL Shop] Fetched ${all.length} products from Printify (1 page)`);
    return all;
  }
  // Page 1 was full, so more pages exist. Fire the next several in
  // parallel (353 products ≈ 8 pages; cap the batch well above that)
  // and stop at the first short/empty page. Printify's `total` field is
  // stale (it under-counts the shop), so never trust it to stop paging.
  // A page that errors is retried once — a transient failure on an early
  // page must not silently drop every page after it.
  // Fetch in batches of 7 and stop after a short page: firing pages
  // 2-30 all at once (16 guaranteed-empty) invited Printify throttling.
  const results = [];
  for (let start = 2; start <= 30; start += 7) {
    const pages = [];
    for (let page = start; page < Math.min(start + 7, 31); page++) pages.push(page);
    const batch = await Promise.all(
    pages.map(async (page) => {
      try {
        const data = await printifyFetch(`shops/${process.env.PRINTIFY_SHOP_ID}/products.json?limit=${limit}&page=${page}`);
        return { page, items: data.data || data || [], error: false };
      } catch (err) {
        console.warn(`Printify page ${page} failed, retrying once:`, err.message);
        try {
          const data = await printifyFetch(`shops/${process.env.PRINTIFY_SHOP_ID}/products.json?limit=${limit}&page=${page}`);
          return { page, items: data.data || data || [], error: false };
        } catch (retryErr) {
          console.warn(`Printify page ${page} failed twice, stopping there:`, retryErr.message);
          return { page, items: [], error: true };
        }
      }
    })
    );
    results.push(...batch);
    if (batch.some(r => r.error || r.items.length < limit)) break;
  }
  results.sort((a, b) => a.page - b.page);
  let pageCount = 1;
  for (const { page, items, error } of results) {
    if (error) break; // a twice-failed page: stop, keep what we have
    if (!items.length) break;
    all.push(...items);
    pageCount = page;
    if (items.length < limit) break;
  }
  console.log(`🌌 [NLBL Shop] Fetched ${all.length} products from Printify (${pageCount} page(s))`);
  return all;
}

// Maps one Printify product to the shop's catalog shape. Shared by the
// Realistic mockup override for the AOP varsity jackets (blueprint 1499,
// provider 14 ArtsAdd): Printify has no sewn-garment mockup for this
// blueprint — its "mockup" is the flat cut-and-sew pattern (dashed cut
// lines, gray seam allowances, gray pocket/zipper blocks), which reads
// as a sewing pattern, not a product a customer would wear. These 13
// products instead show a realistic finished-jacket photo stored in
// public/mockups/. Match by Printify product id so no other product
// is affected. The mockup shows the BACK of the jacket, where each
// product's identity lives (GILES + number, or the wolf + bleeding
// rose on the custom letterman). The local files must exist in
// public/mockups/ before this ships — the JPGs are binary and are
// uploaded to the repo separately from this code change.
const VARSITY_MOCKUP_OVERRIDES = {
  '6b128459e78cf83f7903a539': '/mockups/varsity-custom-letterman.jpg',
  '6b1285c96a6bca4c0e0be6a3': '/mockups/varsity-giles-11.jpg',
  '6b1285cce78cf83f7903a68d': '/mockups/varsity-giles-22.jpg',
  '6b1285d0528c6390880e7568': '/mockups/varsity-giles-7.jpg',
  '6b1285d3528c6390880e756c': '/mockups/varsity-giles-34.jpg',
  '6b1285d6608be6f87408eaa8': '/mockups/varsity-giles-10.jpg',
  '6b1285d9528c6390880e7574': '/mockups/varsity-giles-24.jpg',
  // Women's AOP varsity (Dec 15, 2026): finished-jacket mockups hosted
  // on Printify image storage (binary JPGs can't go through push_files);
  // local copies in files/varsity-mockups/ if ever moved to public/mockups/.
  '6b15d728d19229c65205d7d1': 'https://pfy-prod-image-storage.s3.us-east-2.amazonaws.com/26480921/f7535709-4f20-49c4-b5e7-e9c39175d918',
  '6b15d735cde078f568103c09': 'https://pfy-prod-image-storage.s3.us-east-2.amazonaws.com/26480921/19635c10-e710-43a2-8ce2-50c1d29e2b20',
  '6b15d6f4d3cf4df8eb0ea80b': 'https://pfy-prod-image-storage.s3.us-east-2.amazonaws.com/26480921/3d361117-1f57-4599-87ba-89e7638bc0fe',
  '6b11a4ce7ced742ca40bd6b7': 'https://pfy-prod-image-storage.s3.us-east-2.amazonaws.com/26480921/abaddfca-4077-4a97-a530-a0e5b493a0f2',
  '6b15d7411dc2407ff90785cd': 'https://pfy-prod-image-storage.s3.us-east-2.amazonaws.com/26480921/9d1806ea-9e66-4103-b95e-24a1b28a348a',
  '6b15d71ce0889f5f13080452': 'https://pfy-prod-image-storage.s3.us-east-2.amazonaws.com/26480921/5e2da2db-8efe-4fb0-be2c-6a4eda5a5462',
};

// full-catalog fetch and the single-page fetch (the shop loads page by
// page so it renders incrementally instead of waiting for all 353).
const INTERNAL_TAG = /catalog upgrade|proof|internal|draft|b1[ab]\b|nlblitmw/i;
function isPublished(p) { return !!(p && p.external && (p.external.id || p.external.handle)); }
function mapPrintifyProduct(p, fallbackImage) {
  const { type, basePrice } = classifyProduct(p.title, p.tags);
  // Display image: it must show where the design actually is, never a
  // blank side. Printify's list includes print_areas, so find which
  // positions carry artwork, then prefer a mockup of one of those
  // positions (front first, then back). The old code always preferred the
  // back mockup, so front-print products showed a blank back.
  const imgs = (p.images || []);
  const designed = new Set();
  for (const area of (p.print_areas || [])) {
    for (const ph of (area.placeholders || [])) {
      if (ph.images && ph.images.length) designed.add(ph.position);
    }
  }
  const byPos = (pos) => imgs.find(img => img.position === pos);
  const best =
    (designed.has('front') ? byPos('front') : null) ||
    (designed.has('back') ? byPos('back') : null) ||
    [...designed].map(byPos).find(Boolean) ||
    byPos('all') ||
    imgs.find(img => img.is_default) ||
    imgs[0];
  // Varsity override: use the realistic local mockup instead of
  // Printify's flat cut-and-sew pattern (see VARSITY_MOCKUP_OVERRIDES).
  const varsityMockup = VARSITY_MOCKUP_OVERRIDES[p.id] || null;
  const image = varsityMockup || (best?.src) || imgs[0]?.src || fallbackImage;
  // Real variant data: first enabled variant drives PayPal checkout (variant_id) and pricing
  const variants = (p.variants || []).filter(v => v.is_enabled !== false);
  const firstVariant = variants[0] || (p.variants || [])[0] || null;
  // Display price = MINIMUM enabled variant price ("from $X"). The first
  // enabled variant is often the LARGEST size (pet bed first variant
  // 50x40 $135.99, starts $49.99; Sphinx canvas showed $168.99, starts
  // $26.99 — Dec 23 2026 price audit, 31 products displayed >$5 above
  // starting price). Cart/checkout never use this display price: they
  // charge the selected variant's exact price, and the server
  // re-verifies against Printify, so FOUNDING10 math is unaffected.
  const enabledPrices = (p.variants || [])
    .filter(v => v.is_enabled !== false && typeof v.price === 'number')
    .map(v => v.price);
  const priceCents = enabledPrices.length ? Math.min(...enabledPrices) : (firstVariant?.price ?? basePrice);
  const priceVaries = enabledPrices.length > 1 && Math.max(...enabledPrices) > priceCents;
  // Image list: when the varsity override applies, the realistic mockup
  // goes first so anything reading images[0] shows the finished jacket.
  const printifyImages = imgs.map(i => i.src).filter(Boolean);
  const images = varsityMockup
    ? [varsityMockup, ...printifyImages]
    : (printifyImages.length ? printifyImages : (image ? [image] : []));
  return {
    id: p.id,
    title: p.title,
    description: p.description || '',
    category: type,
    price: (priceCents / 100).toFixed(2),
    priceCents,
    priceVaries,
    variant_id: firstVariant?.id || null,
    variantCount: variants.length,
    // Full variant list: the shop's Quick View builds its size picker
    // from this. (The list action used to drop it, so the modal never
    // had any sizes to offer — the picker rendered empty.)
    variants: variants.map(v => ({ id: v.id, title: v.title, price: v.price, is_enabled: v.is_enabled })),
    image,
    images,
    tags: (p.tags || []).filter(t => !INTERNAL_TAG.test(String(t))),
    published: true,
    inStock: true,
  };
}

async function fetchPrintifyCatalog() {
  if (!process.env.PRINTIFY_API_KEY || !process.env.PRINTIFY_SHOP_ID) throw new Error('Missing PRINTIFY_API_KEY or PRINTIFY_SHOP_ID');
  const items = await fetchAllShopProducts();
  const logos = loadLogos();
  const fallbackImage = logos[0]?.publicUrl || null;
  return items.filter(isPublished).map(p => mapPrintifyProduct(p, fallbackImage));
}

// Fetches ONE Printify page (for the shop's incremental load). One page is
// a single Printify call (~a few seconds), so the shop can render the
// first 50 products long before the whole 353-product catalog arrives.
async function fetchShopProductsPage(page, limit = 50) {
  if (!process.env.PRINTIFY_API_KEY || !process.env.PRINTIFY_SHOP_ID) throw new Error('Missing PRINTIFY_API_KEY or PRINTIFY_SHOP_ID');
  const data = await printifyFetch(`shops/${process.env.PRINTIFY_SHOP_ID}/products.json?limit=${limit}&page=${page}`);
  const items = data.data || data || [];
  const logos = loadLogos();
  const fallbackImage = logos[0]?.publicUrl || null;
  // Published-only: unpublished proofs/rejected pieces must never be buyable.
  return { products: items.filter(isPublished).map(p => mapPrintifyProduct(p, fallbackImage)), rawCount: items.length };
}

// Fallback base price (cents) when a product has no variant pricing
function basePriceCents(title) {
  return classifyProduct(title).basePrice;
}

async function printifyFetch(endpoint, method = 'GET', body = null) {
  const PRINTIFY_API_KEY = process.env.PRINTIFY_API_KEY;
  const PRINTIFY_SHOP_ID = process.env.PRINTIFY_SHOP_ID;
  if (!PRINTIFY_API_KEY) throw new Error('PRINTIFY_API_KEY not set');
  const opts = { method, headers: { 'Authorization': `Bearer ${PRINTIFY_API_KEY}`, 'Content-Type': 'application/json' } };
  if (body) opts.body = JSON.stringify(body);

  const resp = await fetch(`https://api.printify.com/v1/${endpoint}`, opts);
  if (!resp.ok) {
    const errText = await resp.text();
    console.error(`Printify API ${endpoint} responded with ${resp.status}:`, errText);
    throw new Error(`Printify API ${resp.status} error`);
  }
  return resp.json();
}

async function requireAdmin(req, res) {
  if (!(await verifyAdmin(req))) {
    res.status(401).json({ success: false, error: 'Authentication required' });
    return false;
  }
  return true;
}

let mergedCatalogCache = { at: 0, promise: null };
async function getMergedCatalog(cacheMode) {
  // Warm-instance cache (5 min) + in-flight dedupe: repeat catalog hits
  // skip the 14-page Printify fetch entirely. CDN headers do the rest.
  const now = Date.now();
  if (mergedCatalogCache.promise && now - mergedCatalogCache.at < 5 * 60 * 1000) {
    return mergedCatalogCache.promise;
  }
  const promise = getMergedCatalogFresh(cacheMode);
  mergedCatalogCache = { at: now, promise };
  promise.catch(() => { if (mergedCatalogCache.promise === promise) mergedCatalogCache = { at: 0, promise: null }; });
  return promise;
}
async function getMergedCatalogFresh(cacheMode) {
  let printifyProducts;
  try {
    if (cacheMode) {
      const cached = await loadCatalogCache();
      if (cached?.length) { printifyProducts = cached; } else { printifyProducts = await fetchPrintifyCatalog(); await saveCatalogCache(printifyProducts); }
    } else {
      printifyProducts = await fetchPrintifyCatalog();
      await saveCatalogCache(printifyProducts);
    }
  } catch (err) {
    console.warn('Printify catalog unavailable, using local catalog:', err.message);
    printifyProducts = await loadLocalCatalog();
  }

  let dbResult = { rows: [] };
  try {
    await ensureProductsSchema(pool);
    dbResult = await pool.query(`SELECT printify_id, featured, price AS local_price, active AS local_active FROM products WHERE active = true OR featured = true`);
  } catch (err) {
    console.warn('Product overrides unavailable, serving catalog without DB overrides:', err.message);
  }
  const overrides = {};
  dbResult.rows.forEach(row => { overrides[row.printify_id] = { featured: row.featured, localPrice: row.local_price, active: row.local_active }; });
  // Dedupe by normalized title — the Printify shop itself contains duplicate
  // products (e.g. "NLBL No Limits Zodiac Tee" twice, near-duplicate Purple
  // Nebula tees). Keep the first occurrence so the shop doesn't show twins.
  const seenTitles = new Set();
  const deduped = printifyProducts.filter(p => p.published !== false).filter(p => {
    const key = String(p.title || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (!key || seenTitles.has(key)) return false;
    seenTitles.add(key);
    return true;
  });
  const merged = deduped.map(p => {
    const o = overrides[p.id] || {};
    return { ...p, featured: !!o.featured, localPrice: o.localPrice || null, displayPrice: o.localPrice || p.price };
  });
  console.log(`🌌 [NLBL Shop] Merged: ${merged.length} products (Printify: ${printifyProducts.length}, DB: ${dbResult.rows.length})`);
  return merged.sort((a, b) => { if (a.featured && !b.featured) return -1; if (!a.featured && b.featured) return 1; return (a.title || '').localeCompare(b.title || ''); });
}

// Re-fetch the Printify catalog and rewrite the on-disk cache so the shop
// (and any cached reads) pick up newly created products immediately.
// Exported: the mass-products tool calls this after a bulk create run.
export async function refreshCatalogCache() {
  mergedCatalogCache = { at: 0, promise: null };
  const products = await fetchPrintifyCatalog();
  await saveCatalogCache(products);
  return products;
}


// ---- First-party visitor analytics (track + analytics actions) ----
// Anonymous only: session ids are stored as SHA-256 hashes; no IP, email,
// name, or any PII is accepted or stored. The 'muse-verify' session used to
// smoke-test deploys is excluded from every aggregation so counts stay honest.
const TRACK_EVENT_TYPES = new Set(['page_view', 'product_view', 'add_to_cart', 'checkout_start']);
const EXCLUDED_SESSION_HASH = createHash('sha256').update('muse-verify').digest('hex');
const trackRate = new Map(); // session_hash -> {count, start}; best-effort, per-instance

function trackRateOk(key, max = 120) {
  const now = Date.now();
  let rec = trackRate.get(key);
  if (!rec || now - rec.start >= 60000) { rec = { count: 0, start: now }; trackRate.set(key, rec); }
  rec.count += 1;
  if (trackRate.size > 5000) trackRate.clear();
  return rec.count <= max;
}
function cleanTrackStr(v, max) {
  if (v == null) return null;
  const t = String(v).replace(/[<>\u0000-\u001f]/g, '').trim().slice(0, max);
  return t || null;
}

const actions = {
  // Public actions
  list: async (req, res, cacheMode) => {
    // Paged path (?page=N): fetch just this Printify page so the shop can
    // render incrementally — the first 50 products arrive in ~a few
    // seconds instead of waiting for the whole 353-product catalog.
    // hasMore tells the client whether another page exists (a full page
    // means there may be more; a short page means this is the last one).
    // The client dedupes by title across pages (same rule as the full
    // catalog below) and applies the category/search filter per page.
    const page = parseInt(req.query.page, 10);
    if (Number.isFinite(page) && page >= 1) {
      const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 50);
      const pageResult = await fetchShopProductsPage(page, limit);
      let products = pageResult.products;
      // Apply the same DB overrides (featured / local price / active) the
      // full catalog gets — one fast query.
      try {
        await ensureProductsSchema(pool);
        const dbResult = await pool.query(`SELECT printify_id, featured, price AS local_price, active AS local_active FROM products WHERE active = true OR featured = true`);
        const overrides = {};
        dbResult.rows.forEach(row => { overrides[row.printify_id] = { featured: row.featured, localPrice: row.local_price, active: row.local_active }; });
        products = products.map(p => {
          const o = overrides[p.id] || {};
          return { ...p, featured: !!o.featured, localPrice: o.localPrice || null, displayPrice: o.localPrice || p.price };
        });
      } catch (err) {
        console.warn('Product overrides unavailable, serving page without DB overrides:', err.message);
      }
      const hasMore = pageResult.rawCount >= limit;
      res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=86400');
      return res.status(200).json({ success: true, products, page, hasMore, cacheMode });
    }
    const products = await getMergedCatalog(cacheMode);
    res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=86400');
    return res.status(200).json({ success: true, products, total: products.length, featuredCount: products.filter(p => p.featured).length, cacheMode });
  },
  // Public mission-goals counts: aggregate paid-order counts only.
  // No emails, amounts, or product ids ever leave through here.
  goals: async (req, res) => {
    const goals = { today: 5, week: 25, month: 100, founding: 100 };
    try {
      await ensureProductsSchema(pool);
      const { rows } = await pool.query(`
        SELECT
          count(*) FILTER (
            WHERE (created_at AT TIME ZONE 'America/Denver')::date
                = (now() AT TIME ZONE 'America/Denver')::date
          ) AS orders_today,
          count(*) FILTER (
            WHERE date_trunc('week', created_at AT TIME ZONE 'America/Denver')
                = date_trunc('week', now() AT TIME ZONE 'America/Denver')
          ) AS orders_week,
          count(*) FILTER (
            WHERE date_trunc('month', created_at AT TIME ZONE 'America/Denver')
                = date_trunc('month', now() AT TIME ZONE 'America/Denver')
          ) AS orders_month,
          count(*) AS total_orders
        FROM orders
        WHERE upper(coalesce(status, '')) IN ('COMPLETED', 'PAID', 'CAPTURED')
      `);
      const r = rows[0] || {};
      res.setHeader('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=300');
      return res.status(200).json({
        success: true,
        ordersToday: Number(r.orders_today || 0),
        ordersWeek: Number(r.orders_week || 0),
        ordersMonth: Number(r.orders_month || 0),
        totalOrders: Number(r.total_orders || 0),
        goals,
      });
    } catch (err) {
      console.error('Goals counts unavailable:', err.message);
      return res.status(503).json({ success: false, error: 'Goals unavailable' });
    }
  },

  // Public anonymous event ingestion. POST only, allowlisted event types,
  // capped fields, no PII. Returns fast; the tracker ignores failures.
  track: async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'POST') return res.status(405).json({ success: false, error: 'POST only' });
    let body = req.body;
    try {
      if (typeof body === 'string') {
        if (body.length > 4096) return res.status(413).json({ success: false, error: 'Payload too large' });
        body = JSON.parse(body);
      }
    } catch { return res.status(400).json({ success: false, error: 'Invalid JSON' }); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return res.status(400).json({ success: false, error: 'Invalid payload' });
    }
    if (JSON.stringify(body).length > 4096) return res.status(413).json({ success: false, error: 'Payload too large' });
    const eventType = cleanTrackStr(body.event || body.event_type, 32);
    if (!TRACK_EVENT_TYPES.has(eventType)) return res.status(400).json({ success: false, error: 'Unknown event' });
    const sessionId = cleanTrackStr(body.session_id, 128);
    if (!sessionId || sessionId.length < 8 || !/^[A-Za-z0-9_-]+$/.test(sessionId)) {
      return res.status(400).json({ success: false, error: 'Invalid session' });
    }
    const sessionHash = createHash('sha256').update(sessionId).digest('hex');
    if (!trackRateOk(sessionHash) || !trackRateOk('__global__', 2000)) {
      return res.status(429).json({ success: false, error: 'Rate limited' });
    }
    let pagePath = cleanTrackStr(body.path, 200);
    if (pagePath) pagePath = pagePath.split(/[?#]/)[0];
    if (!pagePath || !pagePath.startsWith('/')) pagePath = '/';
    if (/^\/(schematics|workshop)/.test(pagePath)) return res.status(200).json({ success: true, ignored: true });
    let referrerHost = cleanTrackStr(body.referrer_host, 100);
    if (!referrerHost && body.referrer) {
      try { referrerHost = new URL(String(body.referrer)).hostname.slice(0, 100); } catch { referrerHost = null; }
    }
    if (referrerHost && !/^[A-Za-z0-9.-]+$/.test(referrerHost)) referrerHost = null;
    let price = Number(body.price);
    if (!Number.isFinite(price) || price < 0 || price > 100000) price = null;
    try {
      await ensureAnalyticsSchema(pool);
      await pool.query(
        `INSERT INTO analytics_events (event_type, session_hash, path, product_id, product_title, price, referrer_host)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [eventType, sessionHash, pagePath, cleanTrackStr(body.product_id, 128),
         cleanTrackStr(body.product_title, 200), price, referrerHost]
      );
      return res.status(200).json({ success: true });
    } catch (err) {
      console.error('Track insert failed:', err.message);
      return res.status(503).json({ success: false, error: 'Tracking unavailable' });
    }
  },
  // Private schematics aggregation. Workshop-session/Bearer auth required;
  // never cached; payer emails are never selected or returned.
  analytics: async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!(await verifyAdmin(req))) return res.status(401).json({ success: false, error: 'Authentication required' });
    try {
      await ensureAnalyticsSchema(pool);
      try { await ensureProductsSchema(pool); } catch { /* orders may predate schema helper */ }
      const DENVER_DATE = `(created_at AT TIME ZONE 'America/Denver')::date`;
      const TODAY = `(now() AT TIME ZONE 'America/Denver')::date`;
      const windows = [
        ['today', `${DENVER_DATE} = ${TODAY}`],
        ['last7d', `${DENVER_DATE} >= ${TODAY} - interval '6 days'`],
        ['last30d', `${DENVER_DATE} >= ${TODAY} - interval '29 days'`],
      ];
      const eventCols = windows.map(([k, cond]) => `
        count(DISTINCT session_hash) FILTER (WHERE event_type = 'page_view' AND ${cond}) AS visitors_${k},
        count(*) FILTER (WHERE event_type = 'page_view' AND ${cond}) AS pageviews_${k},
        count(*) FILTER (WHERE event_type = 'product_view' AND ${cond}) AS product_views_${k},
        count(*) FILTER (WHERE event_type = 'add_to_cart' AND ${cond}) AS add_to_cart_${k},
        count(*) FILTER (WHERE event_type = 'checkout_start' AND ${cond}) AS checkout_starts_${k}`).join(',');
      const summaryQ = pool.query(
        `SELECT ${eventCols}, min(created_at) AS tracking_since
         FROM analytics_events WHERE session_hash <> $1`, [EXCLUDED_SESSION_HASH]);
      const hourlyQ = pool.query(`
        SELECT to_char(b.bucket, 'YYYY-MM-DD"T"HH24:00') AS bucket,
          count(DISTINCT e.session_hash) FILTER (WHERE e.event_type = 'page_view') AS visitors,
          count(*) FILTER (WHERE e.event_type = 'page_view') AS pageviews,
          count(*) FILTER (WHERE e.event_type = 'product_view') AS product_views,
          count(*) FILTER (WHERE e.event_type = 'add_to_cart') AS add_to_cart,
          count(*) FILTER (WHERE e.event_type = 'checkout_start') AS checkout_starts
        FROM generate_series(
          date_trunc('hour', now() AT TIME ZONE 'America/Denver') - interval '23 hours',
          date_trunc('hour', now() AT TIME ZONE 'America/Denver'),
          interval '1 hour') AS b(bucket)
        LEFT JOIN analytics_events e
          ON date_trunc('hour', e.created_at AT TIME ZONE 'America/Denver') = b.bucket
         AND e.session_hash <> $1
        GROUP BY b.bucket ORDER BY b.bucket`, [EXCLUDED_SESSION_HASH]);
      const dailyQ = pool.query(`
        SELECT to_char(b.bucket, 'YYYY-MM-DD') AS bucket,
          count(DISTINCT e.session_hash) FILTER (WHERE e.event_type = 'page_view') AS visitors,
          count(*) FILTER (WHERE e.event_type = 'page_view') AS pageviews,
          count(*) FILTER (WHERE e.event_type = 'product_view') AS product_views,
          count(*) FILTER (WHERE e.event_type = 'add_to_cart') AS add_to_cart,
          count(*) FILTER (WHERE e.event_type = 'checkout_start') AS checkout_starts
        FROM generate_series(
          (now() AT TIME ZONE 'America/Denver')::date - interval '29 days',
          (now() AT TIME ZONE 'America/Denver')::date,
          interval '1 day') AS b(bucket)
        LEFT JOIN analytics_events e
          ON (e.created_at AT TIME ZONE 'America/Denver')::date = b.bucket::date
         AND e.session_hash <> $1
        GROUP BY b.bucket ORDER BY b.bucket`, [EXCLUDED_SESSION_HASH]);
      const topQ = pool.query(`
        SELECT product_id, max(product_title) AS product_title,
          count(*) FILTER (WHERE event_type = 'product_view') AS views,
          count(*) FILTER (WHERE event_type = 'add_to_cart') AS carts,
          count(*) FILTER (WHERE event_type = 'checkout_start') AS checkouts,
          max(price) AS price
        FROM analytics_events
        WHERE session_hash <> $1 AND product_id IS NOT NULL
          AND ${DENVER_DATE} >= ${TODAY} - interval '29 days'
        GROUP BY product_id
        ORDER BY views DESC, carts DESC, checkouts DESC LIMIT 10`, [EXCLUDED_SESSION_HASH]);
      const recentQ = pool.query(`
        SELECT event_type, path, product_id, product_title, price, referrer_host, created_at
        FROM analytics_events WHERE session_hash <> $1
        ORDER BY created_at DESC LIMIT 30`, [EXCLUDED_SESSION_HASH]);
      const referrersQ = pool.query(`
        SELECT coalesce(referrer_host, 'direct / unknown') AS host,
          count(DISTINCT session_hash) AS visitors, count(*) AS pageviews
        FROM analytics_events
        WHERE session_hash <> $1 AND event_type = 'page_view'
          AND ${DENVER_DATE} >= ${TODAY} - interval '29 days'
        GROUP BY 1 ORDER BY visitors DESC, pageviews DESC LIMIT 8`, [EXCLUDED_SESSION_HASH]);
      const pagesQ = pool.query(`
        SELECT coalesce(path, '/') AS path, count(*) AS pageviews,
          count(DISTINCT session_hash) AS visitors
        FROM analytics_events
        WHERE session_hash <> $1 AND event_type = 'page_view'
          AND ${DENVER_DATE} >= ${TODAY} - interval '29 days'
        GROUP BY 1 ORDER BY pageviews DESC LIMIT 8`, [EXCLUDED_SESSION_HASH]);
      const [summaryR, hourlyR, dailyR, topR, recentR, referrersR, pagesR] =
        await Promise.all([summaryQ, hourlyQ, dailyQ, topQ, recentQ, referrersQ, pagesQ]);

      // Orders/revenue: paid statuses only, same rule as action=goals.
      let orders = { today: 0, last7d: 0, last30d: 0, total: 0 };
      let revenue = { today: 0, last7d: 0, last30d: 0, total: 0 };
      let recentOrders = [];
      try {
        const orderCols = windows.map(([k, cond]) => `
          count(*) FILTER (WHERE ${cond}) AS orders_${k},
          coalesce(sum(amount) FILTER (WHERE ${cond}), 0) AS revenue_${k}`).join(',');
        const { rows } = await pool.query(`
          SELECT ${orderCols}, count(*) AS orders_total, coalesce(sum(amount), 0) AS revenue_total
          FROM orders
          WHERE upper(coalesce(status, '')) IN ('COMPLETED', 'PAID', 'CAPTURED')`);
        const r = rows[0] || {};
        for (const [k] of windows) { orders[k] = Number(r[`orders_${k}`] || 0); revenue[k] = Number(r[`revenue_${k}`] || 0); }
        orders.total = Number(r.orders_total || 0);
        revenue.total = Number(r.revenue_total || 0);
        const recent = await pool.query(`
          SELECT id, product_id, amount, status, created_at FROM orders
          WHERE upper(coalesce(status, '')) IN ('COMPLETED', 'PAID', 'CAPTURED')
          ORDER BY created_at DESC LIMIT 10`);
        recentOrders = recent.rows.map(o => ({
          id: o.id, productId: o.product_id, amount: Number(o.amount || 0),
          status: o.status, createdAt: o.created_at,
        }));
      } catch (err) {
        console.warn('Analytics orders unavailable:', err.message);
      }
      let catalogDbCount = null;
      try {
        const { rows } = await pool.query(`SELECT count(*) AS n FROM products WHERE active = true`);
        catalogDbCount = Number(rows[0]?.n || 0);
      } catch { catalogDbCount = null; }

      const s = summaryR.rows[0] || {};
      const summary = {};
      for (const [k] of windows) {
        summary[k] = {
          visitors: Number(s[`visitors_${k}`] || 0),
          pageviews: Number(s[`pageviews_${k}`] || 0),
          productViews: Number(s[`product_views_${k}`] || 0),
          addToCart: Number(s[`add_to_cart_${k}`] || 0),
          checkoutStarts: Number(s[`checkout_starts_${k}`] || 0),
          orders: orders[k],
          revenue: revenue[k],
        };
      }
      const series = rows => rows.map(r => ({
        bucket: r.bucket,
        visitors: Number(r.visitors || 0),
        pageviews: Number(r.pageviews || 0),
        productViews: Number(r.product_views || 0),
        addToCart: Number(r.add_to_cart || 0),
        checkoutStarts: Number(r.checkout_starts || 0),
      }));
      const f = summary.last30d;
      return res.status(200).json({
        success: true,
        generatedAt: new Date().toISOString(),
        timezone: 'America/Denver',
        trackingSince: s.tracking_since || null,
        summary,
        hourly24h: series(hourlyR.rows),
        daily30d: series(dailyR.rows),
        funnel30d: [
          { stage: 'visitors', count: f.visitors },
          { stage: 'product_views', count: f.productViews },
          { stage: 'add_to_cart', count: f.addToCart },
          { stage: 'checkout_starts', count: f.checkoutStarts },
          { stage: 'orders', count: f.orders },
        ],
        topProducts: topR.rows.map(r => ({
          productId: r.product_id, title: r.product_title || r.product_id,
          views: Number(r.views || 0), carts: Number(r.carts || 0),
          checkouts: Number(r.checkouts || 0),
          price: r.price == null ? null : Number(r.price),
        })),
        referrers: referrersR.rows.map(r => ({
          host: r.host, visitors: Number(r.visitors || 0), pageviews: Number(r.pageviews || 0),
        })),
        topPages: pagesR.rows.map(r => ({
          path: r.path, pageviews: Number(r.pageviews || 0), visitors: Number(r.visitors || 0),
        })),
        recentActivity: recentR.rows.map(r => ({
          eventType: r.event_type, path: r.path, productId: r.product_id,
          productTitle: r.product_title,
          price: r.price == null ? null : Number(r.price),
          referrerHost: r.referrer_host, createdAt: r.created_at,
        })),
        recentOrders,
        revenue,
        ordersTotal: orders.total,
        catalog: { dbActiveProducts: catalogDbCount },
      });
    } catch (err) {
      console.error('Analytics unavailable:', err.message);
      return res.status(503).json({ success: false, error: 'Analytics unavailable' });
    }
  },
  get: async (req, res, cacheMode) => {
    const { id } = req.query;
    const products = await getMergedCatalog(cacheMode);
    const product = products.find(p => p.id === id);
    if (!product) return res.status(404).json({ error: 'Product not found' });
    return res.status(200).json({ success: true, product });
  },
  featured: async (req, res, cacheMode) => {
    const products = (await getMergedCatalog(cacheMode)).filter(p => p.featured);
    return res.status(200).json({ success: true, products: products });
  },
  search: async (req, res, cacheMode) => {
    const { q } = req.query;
    const products = await getMergedCatalog(cacheMode);
    const filtered = products.filter(p => p.title?.toLowerCase().includes(q?.toLowerCase()) || p.description?.toLowerCase().includes(q?.toLowerCase()));
    return res.status(200).json({ success: true, products: filtered });
  },
  syncCatalog: async (req, res) => {
    if (!(await verifyAdmin(req))) return res.status(401).json({ error: 'Authentication required' });
    const products = await refreshCatalogCache();
    return res.status(200).json({ success: true, message: 'Catalog synced', count: products.length });
  },
  sync: async (req, res) => { return actions.syncCatalog(req, res); },
  detail: async (req, res, cacheMode) => {
    const { id } = req.query;
    const products = await getMergedCatalog(cacheMode);
    const product = products.find(p => p.id === id);
    if (!product) return res.status(404).json({ error: 'Product not found' });
    return res.status(200).json({ success: true, product });
  },

  // Admin: Local product CRUD (merged from products/[id].js)
  adminProduct: async (req, res) => {
    const { id } = req.query;
    if (!(await verifyAdmin(req))) return res.status(401).json({ error: 'Authentication required' });

    if (req.method === 'GET') {
      const result = await pool.query('SELECT * FROM products WHERE id = $1', [id]);
      if (!result.rows.length) return res.status(404).json({ success: false, error: 'Not found' });
      return res.status(200).json({ success: true, product: mapProductRow(result.rows[0]) });
    }

    if (req.method === 'PUT') {
      const body = req.body || {};
      const { name, description, price, category, featured } = body;
      const active = typeof body.active === 'boolean' ? body.active : null;
      const { imageUrl } = pickIncomingImageUrl(body);
      const result = await pool.query(
        `UPDATE products SET name = COALESCE($1, name), description = COALESCE($2, description), price = COALESCE($3, price), category = COALESCE($4, category), image_url = COALESCE($5, image_url, image_filename), image_filename = COALESCE($5, image_filename, image_url), active = COALESCE($6, active), featured = COALESCE($7, featured) WHERE id = $8 RETURNING *`,
        [name ?? null, description ?? null, price ?? null, category ?? null, imageUrl ?? null, active, featured, id]
      );
      if (!result.rows.length) return res.status(404).json({ success: false, error: 'Not found' });
      return res.status(200).json({ success: true, product: mapProductRow(result.rows[0]) });
    }

    if (req.method === 'DELETE') {
      await pool.query('DELETE FROM products WHERE id = $1', [id]);
      return res.status(200).json({ success: true });
    }

    return res.status(405).json({ success: false, error: 'Method not allowed.' });
  },

  // Admin: Printify API proxy (merged from printify.js)
  printifyAdmin: async (req, res) => {
    if (!(await requireAdmin(req, res))) return;
    let body = req.body || {};
    if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
    const action = (req.query && (req.query.printifyAction || req.query.action)) || (body && body.action) || 'status';

    try {
      switch (action) {
        case 'status': {
          const hasKey = !!process.env.PRINTIFY_API_KEY;
          const hasShop = !!process.env.PRINTIFY_SHOP_ID;
          let shopInfo = null;
          if (hasKey) {
            try {
              const shops = await printifyFetch('shops.json');
              shopInfo = shops.find(s => String(s.id) === String(process.env.PRINTIFY_SHOP_ID)) || shops[0] || null;
            } catch (e) { shopInfo = { error: e.message }; }
          }
          return res.status(200).json({ status: hasKey && hasShop ? 'connected' : 'not_configured', hasApiKey: hasKey, hasShopId: hasShop, shop: shopInfo, availableActions: ['status', 'catalog', 'list', 'sync', 'import', 'publish', 'adminList'], timestamp: new Date().toISOString() });
        }
        case 'list': {
          if (!process.env.PRINTIFY_API_KEY || !process.env.PRINTIFY_SHOP_ID) return res.status(400).json({ error: 'Missing PRINTIFY_API_KEY or PRINTIFY_SHOP_ID' });
          const products = await fetchAllShopProducts();
          const items = products.map(p => ({ id: p.id, title: p.title, description: p.description, tags: p.tags, images: (p.images || []).map(img => img.src), variants: (p.variants || []).length, ...classifyProduct(p.title, p.tags) }));
          return res.status(200).json({ count: items.length, products: items, timestamp: new Date().toISOString() });
        }
        case 'catalog': {
          if (!process.env.PRINTIFY_API_KEY || !process.env.PRINTIFY_SHOP_ID) return res.status(400).json({ error: 'Missing PRINTIFY_API_KEY or PRINTIFY_SHOP_ID' });
          const products = await fetchAllShopProducts();
          const catalog = products.map(p => {
            const { type, basePrice } = classifyProduct(p.title, p.tags);
            const images = (p.images || []).map(img => img.src);
            return { id: p.id, title: p.title, description: p.description || '', category: type, price: (basePrice / 100).toFixed(2), priceCents: basePrice, image: images[0] || null, images, tags: p.tags || [], inStock: true };
          });
          return res.status(200).json({ catalog });
        }
        case 'sync': {
          const dryRun = (req.query && req.query.dryRun === 'true') || (body && body.dryRun === true);
          const items = await fetchAllShopProducts();
          const results = items.map(p => { const { type, basePrice } = classifyProduct(p.title, p.tags); return { id: p.id, title: p.title, category: type, price: (basePrice / 100).toFixed(2), images: (p.images || []).length, status: dryRun ? 'would_sync' : 'synced' }; });
          return res.status(200).json({ mode: dryRun ? 'dry_run' : 'live', total: results.length, results, message: dryRun ? `Dry run: ${results.length} products would sync.` : `${results.length} products synced.`, timestamp: new Date().toISOString() });
        }
        case 'import': {
          const items = await fetchAllShopProducts();
          return res.status(200).json({ imported: items.length, products: items.map(p => ({ id: p.id, title: p.title, ...classifyProduct(p.title, p.tags) })), message: `${items.length} products imported.`, timestamp: new Date().toISOString() });
        }
case 'adminList': {
          const page = parseInt(req.query.page) || 1;
          const limit = parseInt(req.query.limit) || 20;
          const url = `shops/${process.env.PRINTIFY_SHOP_ID}/products.json?page=${page}&limit=${limit}`;
          const response = await fetch(`https://api.printify.com/v1/${url}`, { headers: { 'Authorization': `Bearer ${process.env.PRINTIFY_API_KEY}`, 'Content-Type': 'application/json' } });
          if (!response.ok) {
            const errText = await response.text();
            return res.status(response.status).json({ success: false, error: `Printify API error: ${response.status}`, details: errText });
          }
          const data = await response.json();
          const products = (data.data || []).map(p => ({
            id: p.id, title: p.title, description: p.description || "", tags: p.tags || [],
            // Real category (leggings/swimwear/candle/...) so the shop filter
            // and labels work — the loader used to see no category at all and
            // lumped everything under "General".
            category: classifyProduct(p.title, p.tags).type,
            images: (p.images || []).map(img => ({ src: img.src, is_default: img.is_default })),
            variants: (p.variants || []).map(v => ({ id: v.id, title: v.title, price: v.price, is_enabled: v.is_enabled })),
            created_at: p.created_at, visible: p.visible, is_locked: p.is_locked
          }));
          console.log(`🌌 [NLBL Printify] Admin list: page=${page}, limit=${limit}, total=${data.total || products.length}`);
          return res.status(200).json({ success: true, products, total: data.total || products.length, page, limit });
        }
        case 'publish': {
          const productId = req.query.productId || body.productId;
          if (!productId) {
            return res.status(400).json({ success: false, error: 'Missing productId for publish action' });
          }
          const publishResult = await printifyFetch(`shops/${process.env.PRINTIFY_SHOP_ID}/products/${encodeURIComponent(productId)}/publish.json`, 'POST');
          return res.status(200).json({ success: true, result: publishResult, timestamp: new Date().toISOString() });
        }
        case 'blueprints': {
          const data = await printifyFetch('catalog/blueprints.json');
          const blueprints = data.data || data || [];
          return res.status(200).json({
            success: true,
            count: blueprints.length,
            blueprints,
            timestamp: new Date().toISOString()
          });
        }
        default:
          return res.status(400).json({ error: `Unknown action: ${action}`, availableActions: ['status', 'catalog', 'list', 'sync', 'import', 'adminList', 'blueprints'] });
      }
    } catch (err) {
      console.error('Printify API Error:', err.message);
      return res.status(500).json({ error: err.message, action, timestamp: new Date().toISOString() });
    }
  }
};

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(200).end();

  const { action = 'list', id } = req.query;
  const cacheMode = await isCacheEnabled();

  try {
    // Route: admin product CRUD -> /api/shop?id=xxx&action=adminProduct (method: GET/PUT/DELETE)
    if (action === 'adminProduct' && id) {
      return await actions.adminProduct({ ...req, query: { ...req.query, id } }, res);
    }

    // Route: Printify admin proxy -> /api/shop?action=printifyAdmin (requires auth)
    if (action === 'printifyAdmin') {
      return await actions.printifyAdmin(req, res);
    }

    // Public catalog routes
    if (actions[action]) {
      console.log(`✨ [NLBL Shop Engine] Action: ${action}`);
      return await actions[action](req, res, cacheMode);
    }

    return res.status(400).json({ error: `Unknown action '${action}'` });
  } catch (err) {
    console.error('✨ [NLBL Shop Engine] Error:', err);
    return res.status(500).json({ error: err.message });
  }
}
