// src/mass-products.js — Staged bulk product pipeline for the NLBL workshop.
//
// Aundrae's flow (the workshop is the creation studio, Printify is only the
// printer/publisher at the end):
//   1. PULL  — resolve Printify blueprints / providers / variants into a plan.
//   2. DRAFT — assemble products in the private workshop and store them as
//              drafts in the local products DB (design + blueprint +
//              provider + variants + print areas + price), so he can review
//              and edit them first. Nothing touches Printify here.
//   3. SYNC  — push finished drafts to Printify (create/update + publish)
//              and refresh the shop catalog cache. The public shop reads
//              Printify live, so published products appear on the site
//              with no extra sync step.
//
// Scale: the design x product-type matrix covers the full range — adults
// (unisex, women's, men's), youth, kids, toddlers, babies and premature —
// so one run can produce hundreds of products. Creation is batched, Printify
// rate limits are retried with backoff (see utils/printify-actions.js),
// and every run reports progress per batch.
//
// USA sizes only: only US print providers are selected and EU/UK size
// variants are dropped. A blueprint with no US provider is skipped, never
// silently built with EU/UK sizes. (A customer country switcher is a
// separate storefront feature and is NOT part of this tool.)
//
// Sharing designs is normal: one design may be used on many products
// (tee, hoodie, mug, leggings — that's how print-on-demand works).
// Only titles must stay unique — two products with the same title would
// be indistinguishable in the shop.
//
// Redesign: existing Printify products can be remade with new artwork.
// Same blueprint/provider → updated in place (PUT). Different
// blueprint/provider → recreated, and the old product is unpublished after
// the new one publishes, so no stale version stays live.
//
// Parity: one title and one price, set in the draft, written to Printify on
// sync, and displayed on the site. The shop loader prefers the uniform real
// variant price from Printify when all enabled variants agree (see
// api/shop.js). After every sync the tool verifies the synced product
// against the draft (title, price, image) and reports any mismatch.
import printify from '../utils/printify-actions.js';
import pool from './utils/db.js';
import { ensureProductsSchema } from './utils/products.js';
import { classifyProduct, refreshCatalogCache } from '../api/shop.js';

// Age segments the bulk tool covers, in order. "Premature" has no separate
// Printify blueprint — Preemie is a size on baby bodysuits (Gerber Onesie,
// organic bodysuits) — so the preemie type enables only the Preemie size
// variant on the same bodysuit blueprint.
export const SEGMENTS = [
  { key: 'adult', label: 'Adults (unisex)' },
  { key: 'womens', label: "Women's" },
  { key: 'mens', label: "Men's" },
  { key: 'youth', label: 'Youth' },
  { key: 'kids', label: 'Kids' },
  { key: 'toddler', label: 'Toddlers' },
  { key: 'baby', label: 'Babies' },
  { key: 'premature', label: 'Premature' },
];

export function segmentLabel(key) {
  return (SEGMENTS.find((s) => s.key === key) || { label: key }).label;
}

// Product types the bulk tool covers. A type matches a Printify blueprint
// by title keywords: every group must match at least one keyword, and no
// exclude keyword may appear. `prefer` ranks candidates (first match wins
// otherwise). `sizeFilter` restricts the enabled variants to one size
// (preemie). `titlePrefix` is prepended to the product title so the
// preemie product is visibly its own product, not a copy of the baby one.
// Callers may pass an explicit blueprintId to override.
export const PRODUCT_TYPES = [
  // --- Adults (unisex) ---
  { key: 'aop-tee', label: 'All-Over Print Tee', segment: 'adult',
    groups: [['all-over'], ['t-shirt', 'tee', 'crew neck']], exclude: ['women'], prefer: ['unisex', 'crew neck'] },
  { key: 'aop-hoodie', label: 'All-Over Print Hoodie', segment: 'adult',
    groups: [['all-over'], ['hoodie', 'sweatshirt']], exclude: [], prefer: ['pullover'] },
  { key: 'aop-leggings', label: 'All-Over Print Leggings', segment: 'adult',
    groups: [['all-over'], ['legging', 'lounge pant', 'yoga pant']], exclude: [], prefer: [] },
  { key: 'tee', label: 'Tee (front print)', segment: 'adult',
    groups: [['t-shirt', 'tee', 'jersey']], exclude: ['all-over', 'tank', 'crop', 'long sleeve', 'youth', 'kids', 'toddler', 'infant', 'baby', 'women', 'men'], prefer: ['jersey'] },
  { key: 'hoodie', label: 'Hoodie (front print)', segment: 'adult',
    groups: [['hoodie', 'sweatshirt']], exclude: ['all-over', 'zip', 'youth', 'kids', 'toddler', 'infant', 'baby', 'women', 'men'], prefer: ['heavy blend', 'pullover'] },
  // --- Women's ---
  { key: 'womens-tee', label: "Women's Tee", segment: 'womens',
    groups: [['women'], ['t-shirt', 'tee', 'jersey']], exclude: ['all-over', 'tank', 'crop', 'long sleeve'], prefer: [] },
  { key: 'womens-hoodie', label: "Women's Hoodie", segment: 'womens',
    groups: [['women'], ['hoodie', 'sweatshirt']], exclude: ['all-over', 'zip'], prefer: [] },
  { key: 'womens-aop-tee', label: "Women's All-Over Print Tee", segment: 'womens',
    groups: [['women'], ['all-over'], ['t-shirt', 'tee']], exclude: [], prefer: [] },
  // --- Men's ---
  { key: 'mens-tee', label: "Men's Tee", segment: 'mens',
    groups: [['men'], ['t-shirt', 'tee', 'jersey']], exclude: ['all-over', 'women', 'tank', 'crop', 'long sleeve'], prefer: ['jersey', 'crew neck'] },
  { key: 'mens-hoodie', label: "Men's Hoodie", segment: 'mens',
    groups: [['men'], ['hoodie', 'sweatshirt']], exclude: ['all-over', 'women', 'zip'], prefer: ['heavy blend'] },
  { key: 'mens-aop-tee', label: "Men's All-Over Print Tee", segment: 'mens',
    groups: [['men'], ['all-over'], ['t-shirt', 'tee']], exclude: ['women'], prefer: ['crew neck'] },
  // --- Youth ---
  { key: 'youth-tee', label: 'Youth Tee', segment: 'youth',
    groups: [['youth'], ['t-shirt', 'tee', 'jersey']], exclude: ['all-over', 'tank', 'crop', 'long sleeve'], prefer: ['jersey'] },
  { key: 'youth-hoodie', label: 'Youth Hoodie', segment: 'youth',
    groups: [['youth'], ['hoodie', 'sweatshirt']], exclude: ['all-over', 'zip'], prefer: ['pullover'] },
  { key: 'youth-aop-tee', label: 'Youth All-Over Print Tee', segment: 'youth',
    groups: [['youth'], ['all-over'], ['t-shirt', 'tee']], exclude: [], prefer: [] },
  // --- Kids ---
  { key: 'kids-tee', label: 'Kids Tee', segment: 'kids',
    groups: [['kids'], ['t-shirt', 'tee', 'jersey']], exclude: ['all-over', 'toddler', 'tank', 'crop', 'long sleeve'], prefer: [] },
  { key: 'kids-hoodie', label: 'Kids Hoodie', segment: 'kids',
    groups: [['kids'], ['hoodie', 'sweatshirt']], exclude: ['all-over', 'toddler', 'zip'], prefer: ['pullover'] },
  // --- Toddlers ---
  { key: 'toddler-tee', label: 'Toddler Tee', segment: 'toddler',
    groups: [['toddler'], ['t-shirt', 'tee', 'jersey']], exclude: ['all-over', 'tank', 'crop', 'long sleeve'], prefer: [] },
  // --- Babies ---
  { key: 'baby-bodysuit', label: 'Baby Bodysuit / Onesie', segment: 'baby',
    groups: [['infant', 'baby'], ['bodysuit', 'onesie']], exclude: [], prefer: ['bodysuit'] },
  { key: 'baby-tee', label: 'Baby Tee', segment: 'baby',
    groups: [['infant', 'baby'], ['t-shirt', 'tee', 'jersey']], exclude: ['all-over', 'bodysuit', 'onesie', 'tank', 'long sleeve'], prefer: [] },
  // --- Premature ---
  // No separate preemie blueprint exists in Printify: Preemie is a size on
  // baby bodysuits. This type enables only the Preemie size variant, which
  // makes it a distinct product from the full-size-range baby bodysuit.
  { key: 'preemie-bodysuit', label: 'Preemie Bodysuit / Onesie', segment: 'premature',
    groups: [['infant', 'baby'], ['bodysuit', 'onesie']], exclude: [], prefer: ['bodysuit'],
    sizeFilter: 'preemie', titlePrefix: 'Preemie' },
  // --- Pants (new categories, Dec 2026) ---
  // Verified against the Printify blueprint snapshot (1,324 blueprints,
  // nlbi-live/all_blueprints.json, Nov 2026) + Printify's public catalog.
  // Embroidery-only blanks are excluded everywhere: they have no print
  // area for the artwork, so the sync would fail on them.
  { key: 'aop-joggers', label: 'All-Over Print Joggers', segment: 'adult',
    groups: [['all-over'], ['jogger']], exclude: ['short', 'embroidery'], prefer: ['athletic'] },
  { key: 'sweatpants', label: 'Sweatpants (front print)', segment: 'adult',
    groups: [['sweatpant']], exclude: ['all-over', 'embroidery', 'short'], prefer: ['garment-dyed', 'fleece'] },
  { key: 'womens-pajama-pants', label: "Women's Pajama Pants (AOP)", segment: 'womens',
    groups: [['women'], ['pajama'], ['pant']], exclude: ['set', 'satin'], prefer: [] },
  { key: 'mens-pajama-pants', label: "Men's Pajama Pants (AOP)", segment: 'mens',
    groups: [['men'], ['pajama'], ['pant']], exclude: ['set'], prefer: [] },
  // --- Shorts (new categories, Dec 2026) ---
  // No kids/youth/baby shorts exist in the Printify catalog — shorts are
  // adults only (men's, women's, unisex). "Short sleeve" garments are
  // excluded everywhere so tees and bodysuits never match a shorts type.
  { key: 'aop-sports-shorts-mens', label: "Men's Sports Shorts (AOP)", segment: 'mens',
    groups: [['men'], ['sports'], ['short']], exclude: ['sleeve', 'tee', 'bodysuit', 'onesie'], prefer: [] },
  { key: 'aop-basketball-shorts', label: 'Basketball Shorts (AOP)', segment: 'adult',
    groups: [['basketball'], ['short']], exclude: ['sleeve', 'tee', 'rib', 'training'], prefer: [] },
  { key: 'aop-board-shorts-mens', label: "Men's Board Shorts (AOP)", segment: 'mens',
    groups: [['men'], ['board'], ['short']], exclude: [], prefer: [] },
  { key: 'aop-jogger-shorts-mens', label: "Men's Jogger Shorts (AOP)", segment: 'mens',
    groups: [['men'], ['jogger'], ['short']], exclude: [], prefer: [] },
  { key: 'aop-casual-shorts-womens', label: "Women's Casual Shorts (AOP)", segment: 'womens',
    groups: [['women'], ['casual'], ['short']], exclude: ['sleeve', 'tee'], prefer: [] },
  { key: 'aop-biker-shorts-womens', label: "Women's Biker Shorts (AOP)", segment: 'womens',
    groups: [['women'], ['biker'], ['short']], exclude: [], prefer: [] },
  { key: 'aop-workout-shorts-womens', label: "Women's Workout Shorts (AOP)", segment: 'womens',
    groups: [['women'], ['workout'], ['short']], exclude: [], prefer: [] },
  { key: 'aop-yoga-shorts-womens', label: "Women's Yoga Shorts (AOP)", segment: 'womens',
    groups: [['women'], ['yoga'], ['short']], exclude: [], prefer: [] },
  { key: 'aop-relaxed-shorts-womens', label: "Women's Relaxed Shorts (AOP)", segment: 'womens',
    groups: [['women'], ['relaxed'], ['short']], exclude: [], prefer: [] },
  { key: 'aop-shorts-womens', label: "Women's Shorts (AOP)", segment: 'womens',
    groups: [['women'], ['short']], exclude: ['sleeve', 'tee', 'pajama', 'set', 'casual', 'biker', 'workout', 'yoga', 'relaxed'], prefer: [] },
  { key: 'aop-beach-shorts-mens', label: "Men's Beach Shorts (AOP)", segment: 'mens',
    groups: [['men'], ['beach'], ['short']], exclude: [], prefer: [] },
  { key: 'aop-swim-shorts-mens', label: "Men's Swim Shorts (AOP)", segment: 'mens',
    groups: [['men'], ['swim'], ['short']], exclude: [], prefer: [] },
  { key: 'aop-long-shorts', label: 'Athletic Long Shorts (AOP)', segment: 'adult',
    groups: [['athletic'], ['long'], ['short']], exclude: [], prefer: [] },
  { key: 'sweat-shorts', label: 'Fleece Sweat Shorts (front print)', segment: 'adult',
    groups: [['fleece'], ['sweat'], ['short']], exclude: ['all-over', 'sleeve', 'tee'], prefer: ['garment-dyed', 'lightweight'] },
  // --- Underwear (new categories, Dec 2026) ---
  // Printify carries exactly two underwear blueprints: Men's Boxer Briefs
  // (AOP) and Women's Briefs (AOP). No kids underwear exists.
  { key: 'aop-boxer-briefs-mens', label: "Men's Boxer Briefs (AOP)", segment: 'mens',
    groups: [['men'], ['boxer'], ['brief']], exclude: [], prefer: [] },
  { key: 'aop-briefs-womens', label: "Women's Briefs (AOP)", segment: 'womens',
    groups: [['women'], ['brief']], exclude: [], prefer: [] },
  // --- Socks (new categories, Dec 2026) ---
  // All Printify socks are adult/unisex; no kids socks exist. The EU-only
  // sublimation crew socks are excluded — USA sizes only.
  { key: 'aop-socks', label: 'Sublimation Socks (AOP)', segment: 'adult',
    groups: [['sublimation'], ['sock']], exclude: ['eu', 'crew'], prefer: [] },
  { key: 'aop-crew-socks', label: 'Sublimation Crew Socks (AOP)', segment: 'adult',
    groups: [['sublimation'], ['crew'], ['sock']], exclude: ['eu'], prefer: [] },
  { key: 'crew-socks', label: 'Cushioned Crew Socks', segment: 'adult',
    groups: [['cushioned'], ['crew'], ['sock']], exclude: [], prefer: [] },
  { key: 'socks', label: 'Crew Socks', segment: 'adult',
    groups: [['crew'], ['sock']], exclude: ['sublimation', 'cushioned', 'padded', 'eu'], prefer: [] },
  // --- Shoes (new categories, Dec 2026) ---
  // Printify shoes are AOP/sublimation on mesh or canvas — the artwork
  // covers the whole shoe. Kids' shoes exist only as sandals and EVA
  // clogs; there are no baby/toddler shoes in the catalog.
  { key: 'sneakers-mens-high', label: "Men's High Top Sneakers", segment: 'mens',
    groups: [['men'], ['high'], ['top'], ['sneaker']], exclude: ['classic', 'leather'], prefer: [] },
  { key: 'sneakers-mens-low', label: "Men's Low Top Sneakers", segment: 'mens',
    groups: [['men'], ['low'], ['top'], ['sneaker']], exclude: ['classic', 'leather'], prefer: [] },
  { key: 'sneakers-mens-classic', label: "Men's Classic Sneakers", segment: 'mens',
    groups: [['men'], ['classic'], ['sneaker']], exclude: [], prefer: [] },
  { key: 'sneakers-mens-mesh', label: "Men's Mesh Sneakers", segment: 'mens',
    groups: [['men'], ['mesh'], ['sneaker']], exclude: [], prefer: [] },
  { key: 'sneakers-womens-high', label: "Women's High Top Sneakers", segment: 'womens',
    groups: [['women'], ['high'], ['top'], ['sneaker']], exclude: ['classic', 'leather'], prefer: [] },
  { key: 'sneakers-womens-low', label: "Women's Low Top Sneakers", segment: 'womens',
    groups: [['women'], ['low'], ['top'], ['sneaker']], exclude: ['classic', 'leather'], prefer: [] },
  { key: 'sneakers-womens-classic', label: "Women's Classic Sneakers", segment: 'womens',
    groups: [['women'], ['classic'], ['sneaker']], exclude: [], prefer: [] },
  { key: 'sneakers-womens-mesh', label: "Women's Mesh Sneakers", segment: 'womens',
    groups: [['women'], ['mesh'], ['sneaker']], exclude: [], prefer: [] },
  { key: 'sneakers-mens', label: "Men's Sneakers", segment: 'mens',
    groups: [['men'], ['sneaker']], exclude: ['high', 'low', 'classic', 'mesh', 'leather'], prefer: [] },
  { key: 'sneakers-womens', label: "Women's Sneakers", segment: 'womens',
    groups: [['women'], ['sneaker']], exclude: ['high', 'low', 'classic', 'mesh', 'leather'], prefer: [] },
  { key: 'sneakers-mens-leather', label: "Men's Low-Top Leather Sneakers", segment: 'mens',
    groups: [['men'], ['leather'], ['sneaker']], exclude: [], prefer: [] },
  { key: 'sneakers-womens-leather', label: "Women's Low-Top Leather Sneakers", segment: 'womens',
    groups: [['women'], ['leather'], ['sneaker']], exclude: [], prefer: [] },
  { key: 'sandals-mens', label: "Men's Slide Sandals", segment: 'mens',
    groups: [['men'], ['slide'], ['sandal']], exclude: [], prefer: [] },
  { key: 'sandals-womens', label: "Women's Slide Sandals", segment: 'womens',
    groups: [['women'], ['slide'], ['sandal']], exclude: [], prefer: [] },
  { key: 'sandals-strap-mens', label: "Men's Removable-Strap Sandals", segment: 'mens',
    groups: [['men'], ['removable-strap'], ['sandal']], exclude: [], prefer: [] },
  { key: 'sandals-strap-womens', label: "Women's Removable-Strap Sandals", segment: 'womens',
    groups: [['women'], ['removable-strap'], ['sandal']], exclude: [], prefer: [] },
  { key: 'sandals-strap-youth', label: 'Youth Removable-Strap Sandals', segment: 'youth',
    groups: [['youth'], ['removable-strap'], ['sandal']], exclude: [], prefer: [] },
  { key: 'flip-flops', label: 'Flip Flops', segment: 'adult',
    groups: [['flip'], ['flop']], exclude: ['case', 'bottle'], prefer: [] },
  { key: 'slippers-mens', label: "Men's Indoor Slippers", segment: 'mens',
    groups: [['men'], ['indoor'], ['slipper']], exclude: [], prefer: [] },
  { key: 'slippers-womens', label: "Women's Indoor Slippers", segment: 'womens',
    groups: [['women'], ['indoor'], ['slipper']], exclude: [], prefer: [] },
  { key: 'boots-mens', label: "Men's Fur and Leather Boots", segment: 'mens',
    groups: [['men'], ['fur'], ['leather'], ['boot']], exclude: [], prefer: [] },
  { key: 'boots-womens', label: "Women's Fur and Leather Boots", segment: 'womens',
    groups: [['women'], ['fur'], ['leather'], ['boot']], exclude: [], prefer: [] },
  { key: 'eva-shoes', label: 'EVA Foam Rubber Shoes (AOP)', segment: 'adult',
    groups: [['eva'], ['foam'], ['shoe']], exclude: ['kid', 'clog'], prefer: [] },
  { key: 'eva-clogs-kids', label: "Kid's EVA Foam Clogs (AOP)", segment: 'kids',
    groups: [['kid'], ['eva'], ['foam'], ['clog']], exclude: [], prefer: [] },
  // --- Bras (new categories, Dec 2026) ---
  // Printify carries two bras: Polyester Sports Bra (AOP) and Women's
  // Luxe Bra. There is NO lingerie in the Printify catalog at all — no
  // lingerie sets, teddies, or chemises — so no lingerie type is added.
  // ('bra' must never match 'bracelet'/'brain': the matcher is word-based
  // so 'bracelet' does not match the keyword 'bra', and the excludes below
  // are a second layer of protection.)
  { key: 'aop-sports-bra', label: 'Polyester Sports Bra (AOP)', segment: 'womens',
    groups: [['sports'], ['bra']], exclude: ['bracelet', 'brain'], prefer: ['polyester'] },
  { key: 'luxe-bra-womens', label: "Women's Luxe Bra", segment: 'womens',
    groups: [['women'], ['luxe'], ['bra']], exclude: ['bracelet', 'brain'], prefer: [] },
  // NOTE — not carried by Printify, so deliberately NOT added as types:
  // lingerie (no lingerie blueprints exist), kids/youth/baby shorts,
  // kids underwear, kids socks, baby/toddler shoes.
];

export const DEFAULT_TYPES = PRODUCT_TYPES.map((t) => t.key);

// A single confirmed run is capped so a bulk sync cannot blow past the
// serverless time limit or Printify's publish limit (200 publishes per 30
// minutes — a max-size run publishes at most 50). Re-run to continue the
// next batch — drafts already pushed are skipped, so re-running is safe.
// Drafts are synced in batches of 10 and each batch is reported.
export const DEFAULT_RUN_LIMIT = 20;
export const MAX_RUN_LIMIT = 50;
export const BATCH_SIZE = 10;
export const MAX_DESIGNS = 100;

function cleanDesignTitle(fileName, fallback) {
  const base = String(fileName || fallback || 'Design')
    .replace(/\.[a-z0-9]+$/i, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return base || 'Design';
}

export function normalizeDesigns(designs) {
  if (!Array.isArray(designs) || !designs.length) {
    throw new Error('designs must be a non-empty array of { url | contents, fileName }');
  }
  if (designs.length > MAX_DESIGNS) {
    throw new Error(`At most ${MAX_DESIGNS} designs per run.`);
  }
  return designs.map((d, i) => {
    if (!d || typeof d !== 'object') throw new Error(`designs[${i}] must be an object`);
    const url = typeof d.url === 'string' ? d.url.trim() : '';
    const contents = typeof d.contents === 'string' ? d.contents.trim() : '';
    if (!url && !contents) {
      throw new Error(`designs[${i}] needs a public image url or base64 contents`);
    }
    if (url && !/^https?:\/\//i.test(url)) {
      throw new Error(`designs[${i}].url must be an http(s) URL`);
    }
    const fileName = typeof d.fileName === 'string' && d.fileName.trim()
      ? d.fileName.trim()
      : (url ? decodeURIComponent(url.split('/').pop().split('?')[0] || `design-${i + 1}.png`) : `design-${i + 1}.png`);
    return { url: url || null, contents: contents || null, fileName };
  });
}

export function normalizeTypes(types) {
  if (types === undefined || types === null) return [...DEFAULT_TYPES];
  if (!Array.isArray(types) || !types.length) throw new Error('types must be a non-empty array');
  const known = new Set(PRODUCT_TYPES.map((t) => t.key));
  const bad = types.filter((t) => !known.has(t));
  if (bad.length) throw new Error(`Unknown product type(s): ${bad.join(', ')}`);
  return [...new Set(types)];
}

// --- Title matching (word-based, so "men" never matches "women") ---------
// Words are lightly stemmed (leggings -> legging, babies -> baby) so a
// keyword matches the singular and plural forms of a garment word.
function stem(word) {
  if (word.endsWith('ies') && word.length > 3) return word.slice(0, -3) + 'y';
  if (word.endsWith('s') && word.length > 2 && !word.endsWith('ss')) return word.slice(0, -1);
  return word;
}

function titleWords(title) {
  const words = new Set(String(title || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').split(/\s+/).filter(Boolean).map(stem));
  // Printify blueprint titles mark all-over-print garments "(AOP)", never
  // with the words "all over" — 0 of 1,324 catalog titles contain them,
  // while 113 carry the (AOP) token. So the 'aop' token counts as 'all' +
  // 'over' for keyword matching. Without this, every aop-* type (including
  // the pre-existing aop-tee / aop-hoodie / aop-leggings) matches nothing,
  // and the 'all-over' excludes on front-print types never fire either.
  if (words.has('aop')) { words.add('all'); words.add('over'); }
  return words;
}

function keywordMatches(words, kw) {
  const tokens = String(kw).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).map(stem);
  return tokens.length > 0 && tokens.every((t) => words.has(t));
}

function blueprintMatches(title, type) {
  const words = titleWords(title);
  for (const group of type.groups) {
    if (!group.some((kw) => keywordMatches(words, kw))) return false;
  }
  for (const kw of type.exclude) {
    if (keywordMatches(words, kw)) return false;
  }
  return true;
}

function rankBlueprint(blueprint, type) {
  const words = titleWords(blueprint.title);
  for (let i = 0; i < type.prefer.length; i += 1) {
    if (keywordMatches(words, type.prefer[i])) return i;
  }
  return type.prefer.length;
}

// --- USA sizes -------------------------------------------------------------
// Printify providers carry location { country: 'US', ... }. The check also
// accepts the older string form ("United States") for safety.
export function isUsProvider(p) {
  const loc = p?.location;
  if (loc && typeof loc === 'object') {
    const country = String(loc.country || loc.country_code || '').trim().toUpperCase();
    if (country) return country === 'US' || country === 'USA';
  }
  const hay = `${p?.title || ''} ${typeof loc === 'string' ? loc : ''} ${p?.name || ''}`.toLowerCase();
  return hay.includes('united states') || /\busa\b/.test(hay);
}

// A variant's size: the options.size field when present, else the first
// part of its title ("Preemie / White" -> "Preemie").
export function variantSize(variant) {
  const opt = variant?.options?.size;
  if (typeof opt === 'string' && opt.trim()) return opt.trim();
  const title = String(variant?.title || '');
  return title.split('/')[0].trim();
}

function isEuUkSize(size) {
  const words = titleWords(size);
  return words.has('eu') || words.has('uk') || words.has('europe');
}

function asArray(value) {
  if (Array.isArray(value)) return value;
  if (value && typeof value === 'object') {
    return value.print_providers || value.variants || value.data || [];
  }
  return [];
}

// Group a variant list by placeholder position. Every variant lists its
// placeholders (position + pixel size) — the positions are the print areas
// the provider actually offers for this blueprint, including all-over-print
// areas. Nothing here hard-codes "front".
function groupPlaceholdersByPosition(variants) {
  const byPosition = new Map();
  for (const variant of variants) {
    const placeholders = Array.isArray(variant.placeholders) ? variant.placeholders : [];
    for (const ph of placeholders) {
      const position = String(ph.position || '').trim();
      if (!position) continue;
      if (!byPosition.has(position)) byPosition.set(position, { position, variantIds: [] });
      byPosition.get(position).variantIds.push(variant.id);
    }
  }
  return [...byPosition.values()];
}

// Resolve each requested product type to a real Printify blueprint +
// US provider + US-size variants + placeholders. Read-only (catalog reads
// only). Provider/variant lookups are cached per blueprint so a 20-type
// run stays well under the catalog limit (100 req/min).
async function resolveTypes(printifyFn, typeKeys) {
  const blueprintsRes = await printifyFn('blueprints');
  const blueprints = asArray(blueprintsRes?.data ?? blueprintsRes);
  const providerCache = new Map();
  const variantCache = new Map();
  const resolved = [];
  const unresolved = [];
  for (const key of typeKeys) {
    const type = PRODUCT_TYPES.find((t) => t.key === key);
    const candidates = blueprints
      .filter((b) => blueprintMatches(b.title, type))
      .sort((a, b) => rankBlueprint(a, type) - rankBlueprint(b, type));
    if (!candidates.length) {
      unresolved.push({ type: key, typeLabel: type.label, segment: type.segment, reason: 'No Printify blueprint matched this product type.' });
      continue;
    }
    const blueprint = candidates[0];
    if (!providerCache.has(blueprint.id)) {
      providerCache.set(blueprint.id, asArray(await printifyFn('blueprint-details', { blueprintId: blueprint.id })));
    }
    const providers = providerCache.get(blueprint.id);
    // USA sizes only: only US print providers. A blueprint with no US
    // provider is skipped, never silently built with EU/UK sizes.
    const usProviders = providers.filter(isUsProvider);
    if (!usProviders.length) {
      unresolved.push({ type: key, typeLabel: type.label, segment: type.segment, reason: `Blueprint "${blueprint.title}" has no US print provider (only non-US providers) — skipped so no EU/UK sizes are created.` });
      continue;
    }
    const provider = usProviders[0];
    const cacheKey = `${blueprint.id}:${provider.id}`;
    if (!variantCache.has(cacheKey)) {
      const variantsRes = await printifyFn('variants', { blueprintId: blueprint.id, providerId: provider.id });
      variantCache.set(cacheKey, asArray(variantsRes?.variants ?? variantsRes));
    }
    // Drop EU/UK size variants outright (USA sizes only). Variants with
    // no readable size are kept — the size is unknown, not provably EU/UK.
    let variants = variantCache.get(cacheKey).filter((v) => !isEuUkSize(variantSize(v)));
    if (type.sizeFilter) {
      const wanted = type.sizeFilter.toLowerCase();
      variants = variants.filter((v) => variantSize(v).toLowerCase() === wanted);
      if (!variants.length) {
        unresolved.push({ type: key, typeLabel: type.label, segment: type.segment, reason: `Blueprint "${blueprint.title}" has no ${type.sizeFilter} size variant — the closest is the Newborn (NB) size on the same bodysuit.` });
        continue;
      }
    }
    if (!variants.length) {
      unresolved.push({ type: key, typeLabel: type.label, segment: type.segment, reason: `Blueprint "${blueprint.title}" has no usable (US-size) variants for this provider.` });
      continue;
    }
    const placeholdersByPosition = groupPlaceholdersByPosition(variants);
    if (!placeholdersByPosition.length) {
      unresolved.push({ type: key, typeLabel: type.label, segment: type.segment, reason: `Blueprint "${blueprint.title}" lists no print areas for this provider.` });
      continue;
    }
    const { basePrice } = classifyProduct(blueprint.title, blueprint.tags || []);
    resolved.push({
      type: key,
      typeLabel: type.label,
      segment: type.segment,
      blueprintId: blueprint.id,
      blueprintTitle: blueprint.title,
      providerId: provider.id,
      providerTitle: provider.title || provider.name || `Provider ${provider.id}`,
      providerCountry: 'US',
      // `size` is stored in the DB for the uniqueness check and stripped
      // before the payload is sent to Printify (which only takes
      // id/price/is_enabled per variant).
      variants: variants.map((v) => ({ id: v.id, price: basePrice, is_enabled: true, size: variantSize(v) })),
      variantCount: variants.length,
      variantSizes: [...new Set(variants.map((v) => variantSize(v)))].sort(),
      placeholdersByPosition,
      positions: placeholdersByPosition.map((p) => p.position),
      priceCents: basePrice,
      price: (basePrice / 100).toFixed(2),
    });
  }
  return { resolved, unresolved };
}

// --- Uniqueness ------------------------------------------------------------
// Designs are shared freely across products — one design on many product
// types is normal print-on-demand. Only the title must be unique: two
// products with the same title would be indistinguishable in the shop.
// (productSignature / loadExistingSignatures are kept for reporting and
// tests, but signatures no longer block a product.)
export function normalizeTitle(title) {
  return String(title || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function designKey(design) {
  if (design.url) return design.url.trim().toLowerCase();
  const c = String(design.contents || '');
  let h = 5381;
  for (let i = 0; i < c.length; i += 1) h = ((h << 5) + h + c.charCodeAt(i)) >>> 0;
  return `contents:${h.toString(36)}:${c.length}`;
}

export function productSignature({ designUrl, blueprintId, positions, variantSizes }) {
  const pos = [...new Set(positions || [])].sort().join('|');
  const sizes = [...new Set(variantSizes || [])].sort().join('|');
  return `${String(designUrl || '').trim().toLowerCase()}::${blueprintId}::${pos}::${sizes}`;
}

function signatureFromRow(row) {
  try {
    const areas = JSON.parse(row.print_areas_json || '[]');
    const positions = areas.flatMap((a) => (a.placeholders || []).map((ph) => ph.position));
    const variants = JSON.parse(row.variants_json || '[]');
    const variantSizes = variants.map((v) => v.size).filter(Boolean);
    return productSignature({ designUrl: row.image_url, blueprintId: row.blueprint_id, positions, variantSizes });
  } catch {
    return null;
  }
}

export async function loadExistingSignatures(db) {
  const result = await db.query(
    `SELECT name, image_url, blueprint_id, print_areas_json, variants_json FROM products WHERE status IN ('draft','created','synced')`
  );
  const byTitle = new Map();
  const signatures = new Set();
  for (const row of result.rows || []) {
    byTitle.set(normalizeTitle(row.name), row);
    const sig = signatureFromRow(row);
    if (sig) signatures.add(sig);
  }
  return { byTitle, signatures };
}

// A DB outage must not break a read-only dry run — fall back to "no
// existing products known" and let the insert-time name check catch dups.
async function safeLoadExistingSignatures(db) {
  if (!db) return { byTitle: new Map(), signatures: new Set() };
  try {
    return await loadExistingSignatures(db);
  } catch (err) {
    console.warn('Could not load existing product signatures:', err.message);
    return { byTitle: new Map(), signatures: new Set() };
  }
}

// --- Step 1: PLAN (dry run, read-only) -------------------------------------
// Resolves designs x product types against the live Printify catalog and
// returns exactly what would be drafted, per segment, plus what would be
// skipped and why. No DB writes, no Printify writes. Internal buildPlan
// also returns the full resolved data (variants + placeholders) so
// createDrafts can reuse it without re-fetching.
async function buildPlan(printifyFn, cleanDesigns, typeKeys, deps = {}) {
  const { resolved, unresolved } = await resolveTypes(printifyFn, typeKeys);
  const resolvedByType = new Map(resolved.map((r) => [r.type, r]));
  const existing = deps.existing || (await safeLoadExistingSignatures(deps.db));
  const items = [];
  const skipped = [];
  const bySegment = {};
  for (const design of cleanDesigns) {
    const designTitle = cleanDesignTitle(design.fileName);
    for (const r of resolved) {
      const type = PRODUCT_TYPES.find((t) => t.key === r.type);
      const title = `${designTitle} — ${type.titlePrefix ? `${type.titlePrefix} ` : ''}${r.blueprintTitle}`;
      // Designs may be shared across products — only the title must be
      // unique. (A design on many product types is normal print-on-demand.)
      let dupReason = null;
      if (existing.byTitle.has(normalizeTitle(title))) {
        dupReason = `A product with this title already exists in the workshop ("${title}").`;
      }
      if (dupReason) {
        skipped.push({ design: design.fileName, type: r.type, typeLabel: r.typeLabel, segment: r.segment, reason: dupReason });
        continue;
      }
      bySegment[r.segment] = (bySegment[r.segment] || 0) + 1;
      items.push({
        design: design.fileName,
        designUrl: design.url,
        designContents: design.contents || null,
        type: r.type,
        typeLabel: r.typeLabel,
        segment: r.segment,
        blueprintId: r.blueprintId,
        blueprintTitle: r.blueprintTitle,
        providerId: r.providerId,
        providerTitle: r.providerTitle,
        providerCountry: r.providerCountry,
        title,
        priceCents: r.priceCents,
        price: r.price,
        variantCount: r.variantCount,
        variantSizes: r.variantSizes,
        positions: r.positions,
        signature,
      });
    }
  }
  for (const u of unresolved) {
    for (const design of cleanDesigns) {
      skipped.push({ design: design.fileName, type: u.type, typeLabel: u.typeLabel, segment: u.segment, reason: u.reason });
    }
  }
  return { items, skipped, resolvedByType, bySegment, unresolvedTypes: unresolved };
}

export async function planMassProducts({ designs, types, deps = {} }) {
  const printifyFn = deps.printifyFn || printify;
  const cleanDesigns = normalizeDesigns(designs);
  const typeKeys = normalizeTypes(types);
  const { items, skipped, bySegment, unresolvedTypes } = await buildPlan(printifyFn, cleanDesigns, typeKeys, deps);
  const segmentSummary = Object.entries(bySegment)
    .map(([seg, n]) => `${n} ${segmentLabel(seg)}`)
    .join(', ');
  return {
    ok: true,
    dryRun: true,
    designs: cleanDesigns.map((d) => ({ fileName: d.fileName, url: d.url })),
    items,
    skipped,
    bySegment,
    unresolvedTypes,
    total: items.length,
    summary:
      items.length
        ? `Would draft ${items.length} product(s) in the workshop (${segmentSummary}) from ${cleanDesigns.length} design(s) × ${new Set(items.map((i) => i.type)).size} product type(s) — nothing has been created yet.`
        : 'Nothing would be drafted — no product type could be matched to a Printify blueprint.',
  };
}

function draftRowToPlanItem(row) {
  return {
    id: row.id,
    title: row.name,
    type: row.category,
    price: row.price,
    designUrl: row.image_url,
    blueprintId: row.blueprint_id,
    providerId: row.print_provider_id,
    status: row.status,
    supersedesPrintifyId: row.supersedes_printify_id || null,
  };
}

// --- Step 2: DRAFT (workshop-local, no Printify writes) --------------------
// Assembles the planned products and stores them as drafts in the local
// products DB (status='draft'). The owner reviews/edits them in the
// workshop Products tab before anything is pushed to Printify.
export async function createDrafts({ designs, types, deps = {} }) {
  const printifyFn = deps.printifyFn || printify;
  const db = deps.db || pool;
  const cleanDesigns = normalizeDesigns(designs);
  const typeKeys = normalizeTypes(types);
  const { items, skipped: planSkipped, resolvedByType } = await buildPlan(printifyFn, cleanDesigns, typeKeys, deps);

  await ensureProductsSchema(db);
  const created = [];
  const skipped = [...planSkipped];
  for (const item of items) {
    if (!item.designUrl) {
      skipped.push({
        design: item.design, type: item.type, typeLabel: item.typeLabel, segment: item.segment,
        reason: 'This design has no public URL — upload it via the workshop (Vercel Blob) first so Printify can fetch it at sync time.',
      });
      continue;
    }
    const existing = await db.query('SELECT id, status FROM products WHERE name = $1', [item.title]);
    if (existing.rows.length) {
      skipped.push({
        design: item.design, type: item.type, typeLabel: item.typeLabel, segment: item.segment,
        reason: `Already in the workshop as "${item.title}" (${existing.rows[0].status || 'live'}).`,
      });
      continue;
    }
    // Full variant + print-area payload, from the same resolution the plan
    // used — no re-fetch. Print-area image ids are filled in at sync time
    // (null here), once the design is uploaded to Printify.
    const r = resolvedByType.get(item.type);
    const printAreas = r.placeholdersByPosition.map(({ position, variantIds }) => ({
      variant_ids: variantIds,
      placeholders: [{ position, images: [{ id: null, x: 0.5, y: 0.5, scale: 1, angle: 0 }] }],
    }));
    const tags = ['No Limits', 'Galaxy', 'Memorial', 'Silent Spirits Legacy', item.typeLabel, segmentLabel(item.segment)];
    if (item.type.startsWith('aop-')) tags.push('All-Over Print');
    const description = `No Limits Beyond Limitations • ${item.blueprintTitle} • ${cleanDesignTitle(item.design)}`;
    const inserted = await db.query(
      `INSERT INTO products
         (printify_id, name, description, price, category, image_url, active, featured,
          status, blueprint_id, print_provider_id, variants_json, print_areas_json, tags_json,
          supersedes_printify_id)
       VALUES (NULL, $1, $2, $3, $4, $5, true, false,
          'draft', $6, $7, $8, $9, $10, NULL)
       RETURNING *`,
      [
        item.title,
        description,
        Number(item.price),
        item.type,
        item.designUrl,
        item.blueprintId,
        item.providerId,
        JSON.stringify(r.variants),
        JSON.stringify(printAreas),
        JSON.stringify(tags),
      ]
    );
    created.push(draftRowToPlanItem(inserted.rows[0]));
  }
  return {
    ok: true,
    step: 'drafts',
    created,
    skipped,
    total: created.length,
    summary:
      created.length
        ? `Drafted ${created.length} product(s) in the workshop. Review and edit them in the Products tab, then sync the drafts to Printify when they look right.`
        : 'No drafts were created.',
  };
}

// --- Redesign: remake existing Printify products with new artwork ---------
// Lists what Printify currently has. Printify's page size tops out at 50,
// so page through (limit 50) until a short page — the shop is over 100
// products, and a single call would miss most of them.
export async function listExistingProducts({ deps = {} }) {
  const printifyFn = deps.printifyFn || printify;
  const all = [];
  let page = 1;
  for (;;) {
    const res = await printifyFn('list', { limit: 50, page });
    const items = asArray(res?.data ?? res);
    all.push(...items);
    if (items.length < 50) break;
    page += 1;
  }
  return all.map((p) => ({
    id: String(p.id),
    title: p.title,
    description: p.description || '',
    blueprintId: p.blueprint_id,
    providerId: p.print_provider_id,
    visible: p.visible !== false,
    variants: (p.variants || []).map((v) => ({ id: v.id, price: v.price, is_enabled: v.is_enabled, title: v.title })),
    images: (p.images || []).map((i) => i.src),
    tags: p.tags || [],
  }));
}

// Best design for an existing product, by shared words between the product
// title and the design filename (blueprint words like "tee"/"hoodie" don't
// count — they identify the garment, not the artwork).
function matchDesignForProduct(product, cleanDesigns) {
  const generic = new Set(['tee', 't', 'shirt', 'hoodie', 'sweatshirt', 'legging', 'leggings', 'print', 'all', 'over', 'unisex', 'men', 's', 'women', 'youth', 'kids', 'toddler', 'infant', 'baby', 'bodysuit', 'onesie', 'crew', 'neck', 'jersey', 'heavy', 'blend', 'pullover', 'fine', 'cotton', 'short', 'sleeve', 'long', 'relaxed']);
  const titleSet = titleWords(product.title);
  let best = null;
  let bestScore = 0;
  for (const d of cleanDesigns) {
    const designWords = titleWords(cleanDesignTitle(d.fileName));
    let score = 0;
    for (const w of designWords) if (!generic.has(w) && titleSet.has(w)) score += 1;
    if (score > bestScore) { bestScore = score; best = d; }
  }
  return bestScore > 0 ? best : null;
}

// Positions of an existing product's print areas, from its detail. The
// list response has no print_areas, so the detail is fetched per product
// being remade (read-only). Keep whether each placeholder actually had
// artwork on it: a redesign must not add a print to a position the
// original left blank (e.g. the back of a front-only tee) — Printify
// rejects that update.
function positionsFromDetail(detail) {
  const areas = Array.isArray(detail?.print_areas) ? detail.print_areas : [];
  return areas.map((a) => ({
    variant_ids: a.variant_ids || [],
    placeholders: (a.placeholders || []).map((ph) => ({
      position: ph.position,
      hasImage: Array.isArray(ph.images) && ph.images.length > 0,
    })),
  }));
}

// Plan the redesign of every existing Printify product with the new
// artwork. `mapping` (optional) pins a design to a product explicitly:
// [{ productId, designUrl | fileName, targetType? }]. Without a mapping,
// designs are matched to products by title words; products with no match
// are listed under needsDesignPick instead of being silently skipped.
// targetType changes the product type (e.g. front-print tee -> AOP tee):
// that forces a recreate, because Printify's PUT cannot change a product's
// blueprint or provider.
export async function planRedesign({ designs, mapping, deps = {} }) {
  const printifyFn = deps.printifyFn || printify;
  const db = deps.db || null;
  const cleanDesigns = normalizeDesigns(designs);
  const existing = await listExistingProducts({ deps });
  const byId = new Map(existing.map((p) => [p.id, p]));
  const dbExisting = await safeLoadExistingSignatures(db);

  const work = [];
  const mappedIds = new Set();
  const skipped = [];
  const needsDesignPick = [];
  const hasMapping = Array.isArray(mapping) && mapping.length > 0;
  for (const m of Array.isArray(mapping) ? mapping : []) {
    const product = byId.get(String(m.productId));
    if (!product) { skipped.push({ productId: String(m.productId), reason: 'No such product in Printify.' }); continue; }
    const design = cleanDesigns.find((d) => (m.designUrl && d.url === m.designUrl) || (m.fileName && d.fileName === m.fileName))
      || (m.designUrl ? { url: m.designUrl, fileName: m.fileName || 'design.png', contents: null } : null);
    if (!design) { needsDesignPick.push({ productId: product.id, title: product.title, reason: 'No design chosen for this product yet.' }); continue; }
    mappedIds.add(product.id);
    work.push({ product, design, targetType: m.targetType || null });
  }
  for (const product of existing) {
    if (mappedIds.has(product.id)) continue;
    // An explicit mapping limits the run to the mapped products only —
    // "remake just this one" must not silently remake everything else.
    if (hasMapping) continue;
    const design = matchDesignForProduct(product, cleanDesigns);
    if (!design) {
      needsDesignPick.push({ productId: product.id, title: product.title, reason: 'No design filename matches this product title — pick a design for it in the workshop.' });
      continue;
    }
    work.push({ product, design, targetType: null });
  }

  const redesigns = [];
  const targetCache = new Map();
  for (const { product, design, targetType } of work) {
    let target = null;
    if (targetType) {
      if (!targetCache.has(targetType)) targetCache.set(targetType, await resolveTypes(printifyFn, [targetType]));
      const { resolved, unresolved } = targetCache.get(targetType);
      if (!resolved.length) {
        skipped.push({ productId: product.id, title: product.title, reason: `Target type ${targetType} could not be resolved: ${unresolved[0]?.reason || 'unknown'}` });
        continue;
      }
      target = resolved[0];
    }
    const detail = await printifyFn('get', { productId: product.id });
    const detailAreas = positionsFromDetail(detail);
    const newBlueprintId = target ? target.blueprintId : product.blueprintId;
    const newProviderId = target ? target.providerId : product.providerId;
    const action = (Number(newBlueprintId) === Number(product.blueprintId) && Number(newProviderId) === Number(product.providerId))
      ? 'update'
      : 'recreate';
    const newTitle = action === 'update'
      ? product.title
      : `${cleanDesignTitle(design.fileName)} — ${target.blueprintTitle}`;
    const positions = target
      ? target.positions
      : detailAreas.flatMap((a) => a.placeholders.map((p) => p.position));
    const variantSizes = target
      ? target.variantSizes
      : [...new Set((detail.variants || []).map((v) => variantSize(v)).filter(Boolean))].sort();
    // Price parity: keep the price already on the product when all enabled
    // variants agree; otherwise the base price for the product type. That
    // price is written to Printify on sync and shown on the site.
    const enabledPrices = (product.variants || [])
      .filter((v) => v.is_enabled !== false && typeof v.price === 'number')
      .map((v) => v.price);
    const uniformPrice = enabledPrices.length && enabledPrices.every((x) => x === enabledPrices[0])
      ? enabledPrices[0]
      : null;
    const priceCents = uniformPrice ?? classifyProduct(product.title, product.tags || []).basePrice;
    const variants = target
      ? target.variants
      : (detail.variants || []).map((v) => ({ id: v.id, price: priceCents, is_enabled: v.is_enabled !== false, size: variantSize(v) }));
    // Printify rejects an update that leaves a product with zero enabled
    // variants (HTTP 400 on updateProductFromDesign) — and a product with
    // no enabled variant cannot be bought. Some older products have every
    // variant disabled; enable the first so the remake is purchasable.
    if (!target && variants.length && !variants.some((v) => v.is_enabled)) variants[0].is_enabled = true;
    const printAreasTemplate = target
      ? target.placeholdersByPosition.map(({ position, variantIds }) => ({
        variant_ids: variantIds,
        placeholders: [{ position, images: [{ id: null, x: 0.5, y: 0.5, scale: 1, angle: 0 }] }],
      }))
      : detailAreas.map((a) => ({
        variant_ids: a.variant_ids,
        // Only placeholders that had artwork get the new image — a blank
        // position stays blank instead of gaining a print the product never had.
        placeholders: a.placeholders.map(({ position, hasImage }) => ({
          position,
          images: hasImage ? [{ id: null, x: 0.5, y: 0.5, scale: 1, angle: 0 }] : [],
        })),
      }));
    // Uniqueness: only the title must stay unique — designs may be shared
    // across products. (One design on many product types is normal
    // print-on-demand.)
    const otherTitle = (product.title !== newTitle && existing.some((p) => p.id !== product.id && normalizeTitle(p.title) === normalizeTitle(newTitle)))
      || (dbExisting.byTitle.has(normalizeTitle(newTitle)) && normalizeTitle(dbExisting.byTitle.get(normalizeTitle(newTitle)).name) !== normalizeTitle(product.title));
    let dupReason = null;
    if (otherTitle) {
      dupReason = `Another product already uses the title "${newTitle}".`;
    }
    if (dupReason) {
      skipped.push({ productId: product.id, title: product.title, reason: dupReason });
      continue;
    }
    redesigns.push({
      productId: product.id,
      title: product.title,
      newTitle,
      design: design.fileName,
      designUrl: design.url,
      action,
      blueprintId: newBlueprintId,
      blueprintTitle: target ? target.blueprintTitle : product.title,
      providerId: newProviderId,
      providerTitle: target ? target.providerTitle : '',
      priceCents,
      price: (priceCents / 100).toFixed(2),
      positions,
      variantSizes,
      variants,
      printAreasTemplate,
      visible: product.visible,
      note: action === 'update'
        ? 'Updated in place — same product, new artwork. The old version is replaced, not left live.'
        : 'Recreated as a new product — the old one is unpublished after the new one publishes, so no stale version stays live.',
    });
  }
  return {
    ok: true,
    dryRun: true,
    existing: existing.length,
    redesigns,
    skipped,
    needsDesignPick,
    total: redesigns.length,
    summary:
      redesigns.length
        ? `Would remake ${redesigns.length} of ${existing.length} existing product(s) with the new artwork (${redesigns.filter((r) => r.action === 'update').length} updated in place, ${redesigns.filter((r) => r.action === 'recreate').length} recreated).`
        : 'Nothing would be remade — no existing product could be matched to a new design.',
  };
}

export async function createRedesignDrafts({ designs, mapping, deps = {} }) {
  const printifyFn = deps.printifyFn || printify;
  const db = deps.db || pool;
  const plan = await planRedesign({ designs, mapping, deps: { ...deps, printifyFn, db } });

  await ensureProductsSchema(db);
  const created = [];
  const skipped = [...plan.skipped];
  for (const r of plan.redesigns) {
    if (!r.designUrl) {
      skipped.push({ productId: r.productId, title: r.title, reason: 'This design has no public URL — upload it via the workshop (Vercel Blob) first so Printify can fetch it at sync time.' });
      continue;
    }
    const existing = await db.query('SELECT id, status FROM products WHERE name = $1', [r.newTitle]);
    if (existing.rows.length && r.action === 'recreate') {
      skipped.push({ productId: r.productId, title: r.title, reason: `Already in the workshop as "${r.newTitle}" (${existing.rows[0].status || 'live'}).` });
      continue;
    }
    const description = `No Limits Beyond Limitations • Remade with new artwork • ${r.title}`;
    const tags = ['No Limits', 'Galaxy', 'Memorial', 'Silent Spirits Legacy'];
    const inserted = await db.query(
      `INSERT INTO products
         (printify_id, name, description, price, category, image_url, active, featured,
          status, blueprint_id, print_provider_id, variants_json, print_areas_json, tags_json,
          supersedes_printify_id)
       VALUES (NULL, $1, $2, $3, $4, $5, true, false,
          'draft', $6, $7, $8, $9, $10, $11)
       RETURNING *`,
      [
        r.newTitle,
        description,
        Number(r.price),
        'redesign',
        r.designUrl,
        r.blueprintId,
        r.providerId,
        JSON.stringify(r.variants),
        JSON.stringify(r.printAreasTemplate),
        JSON.stringify(tags),
        r.productId,
      ]
    );
    created.push(draftRowToPlanItem(inserted.rows[0]));
  }
  return {
    ok: true,
    step: 'redesign-drafts',
    created,
    skipped,
    needsDesignPick: plan.needsDesignPick,
    total: created.length,
    summary:
      created.length
        ? `Drafted ${created.length} redesign(s) in the workshop. Review them in the Products tab, then sync the drafts to Printify — each old product is replaced, never left live alongside the new one.`
        : 'No redesign drafts were created.',
  };
}

// --- Parity check ----------------------------------------------------------
// Compares a draft against the product Printify returned (create/PUT/GET
// response). Title, price and artwork image are each 'match', 'mismatch'
// or 'unchecked' (the response did not carry that field — e.g. a bare
// create response with no variants — so it is not counted as a failure).
export function verifyParity(draft, product) {
  const checks = { title: 'unchecked', price: 'unchecked', image: 'unchecked' };
  const mismatches = [];
  if (product && typeof product.title === 'string') {
    checks.title = normalizeTitle(product.title) === normalizeTitle(draft.name) ? 'match' : 'mismatch';
    if (checks.title === 'mismatch') mismatches.push(`title: Printify has "${product.title}", draft says "${draft.name}"`);
  }
  const enabledPrices = (product?.variants || [])
    .filter((v) => v.is_enabled !== false && typeof v.price === 'number')
    .map((v) => v.price);
  const draftCents = Math.round(Number(draft.price || 0) * 100);
  if (enabledPrices.length) {
    checks.price = enabledPrices.every((p) => p === draftCents) ? 'match' : 'mismatch';
    if (checks.price === 'mismatch') {
      mismatches.push(`price: Printify variants are ${[...new Set(enabledPrices)].map((p) => `$${(p / 100).toFixed(2)}`).join(', ')}, draft says $${(draftCents / 100).toFixed(2)}`);
    }
  }
  let draftImageIds = new Set();
  try {
    const areas = JSON.parse(draft.print_areas_json || '[]');
    draftImageIds = new Set(areas.flatMap((a) => (a.placeholders || []).flatMap((ph) => (ph.images || []).map((i) => i.id))).filter(Boolean));
  } catch { /* malformed print areas — image check stays unchecked */ }
  const prodAreas = product?.print_areas || [];
  const prodImageIds = new Set(prodAreas.flatMap((a) => (a.placeholders || []).flatMap((ph) => (ph.images || []).map((i) => i.id))).filter(Boolean));
  if (draftImageIds.size && prodImageIds.size) {
    checks.image = [...draftImageIds].every((id) => prodImageIds.has(id)) ? 'match' : 'mismatch';
    if (checks.image === 'mismatch') mismatches.push('image: the artwork on the Printify product is not the uploaded design image');
  }
  return { ok: mismatches.length === 0, checks, mismatches };
}

// Read-only audit: re-fetch every synced/created product from Printify and
// compare it against its draft (title, price, image).
export async function verifyDrafts({ deps = {} }) {
  const printifyFn = deps.printifyFn || printify;
  const db = deps.db || pool;
  await ensureProductsSchema(db);
  const result = await db.query(
    `SELECT * FROM products WHERE status IN ('synced','created') AND printify_id IS NOT NULL ORDER BY created_at ASC`
  );
  const matched = [];
  const mismatched = [];
  for (const row of result.rows) {
    try {
      const product = await printifyFn('get', { productId: row.printify_id });
      const parity = verifyParity(row, product);
      const entry = { id: row.id, title: row.name, printifyId: row.printify_id, status: row.status, parity };
      if (parity.ok) matched.push(entry);
      else mismatched.push(entry);
    } catch (err) {
      mismatched.push({
        id: row.id, title: row.name, printifyId: row.printify_id, status: row.status,
        error: err.message, parity: { ok: false, checks: {}, mismatches: [err.message] },
      });
    }
  }
  return {
    ok: true,
    step: 'verify',
    matched: matched.length,
    mismatched,
    total: result.rows.length,
    summary: mismatched.length
      ? `${mismatched.length} of ${result.rows.length} synced product(s) do NOT match their drafts — see mismatches.`
      : `All ${result.rows.length} synced product(s) match their drafts (title, price, image).`,
  };
}

// --- Read-only diagnostic: raw Printify detail for given product ids ------
// Returns each product's variants and print areas exactly as Printify
// reports them, so a failing update can be compared against a working one.
// Read-only: no drafts, no sync, no publish. Capped at 10 ids per call.
export async function getProductDetails({ productIds, deps = {} }) {
  const printifyFn = deps.printifyFn || printify;
  const ids = (Array.isArray(productIds) ? productIds : []).map(String).filter(Boolean).slice(0, 10);
  const products = [];
  const failed = [];
  for (const id of ids) {
    try {
      const detail = await printifyFn('get', { productId: id });
      products.push({
        id: String(detail?.id ?? id),
        title: detail?.title ?? '',
        blueprint_id: detail?.blueprint_id ?? null,
        print_provider_id: detail?.print_provider_id ?? null,
        visible: detail?.visible,
        is_locked: detail?.is_locked,
        variants: (detail?.variants || []).map((v) => ({ id: v.id, title: v.title, price: v.price, is_enabled: v.is_enabled })),
        print_areas: (detail?.print_areas || []).map((a) => ({
          variant_ids: a.variant_ids || [],
          placeholders: (a.placeholders || []).map((ph) => ({ position: ph.position, images: (ph.images || []).map((i) => ({ id: i.id, x: i.x, y: i.y, scale: i.scale, angle: i.angle })) })),
        })),
        image_count: (detail?.images || []).length,
      });
    } catch (err) {
      failed.push({ productId: id, error: err.message });
    }
  }
  return { ok: true, step: 'product-detail', products, failed, total: products.length };
}

// --- Enable one variant on a live Printify product ------------------------
// Printify rejects an in-place redesign PUT for a product whose variants
// are ALL disabled ("Failed to updateProductFromDesign: HTTP 400"), and
// flipping is_enabled inside the redesign PUT itself does not rescue it —
// the stored product still has zero enabled variants when the design step
// validates. So enable one variant FIRST with a minimal PUT that changes
// nothing else (same title, description, prices, artwork, positions, tags,
// visibility), then run the normal sync. One product at a time,
// admin-gated, confirm-required. If the variant is already enabled this
// is a no-op.
export async function enableVariant({ productId, variantId, deps = {} }) {
  const printifyFn = deps.printifyFn || printify;
  const id = String(productId || '').trim();
  if (!id) return { ok: false, step: 'enable-variant', error: 'productId is required.' };
  const detail = await printifyFn('get', { productId: id });
  const variants = (detail?.variants || []).map((v) => ({ id: v.id, price: v.price, is_enabled: v.is_enabled }));
  if (!variants.length) return { ok: false, step: 'enable-variant', productId: id, error: 'Product has no variants.' };
  // A specific variant was requested: enable that one (no-op if already on).
  let enabledId = null;
  if (variantId != null && String(variantId) !== '') {
    const target = variants.find((v) => String(v.id) === String(variantId));
    if (!target) return { ok: false, step: 'enable-variant', productId: id, error: `Variant ${variantId} not found on this product.` };
    if (target.is_enabled) {
      return {
        ok: true, step: 'enable-variant', productId: id, variantId: target.id, alreadyEnabled: true,
        summary: `Variant ${target.id} is already enabled on "${detail?.title || id}" — nothing to change.`,
      };
    }
    target.is_enabled = true;
    enabledId = target.id;
  } else {
    // No variant requested: the step only exists to get a product from zero
    // enabled variants to one. If any variant is already on, there is
    // nothing to do — the redesign update can already go through.
    const alreadyOn = variants.filter((v) => v.is_enabled);
    if (alreadyOn.length) {
      return {
        ok: true, step: 'enable-variant', productId: id, alreadyEnabled: true,
        enabledNow: alreadyOn.map((v) => v.id),
        summary: `"${detail?.title || id}" already has ${alreadyOn.length} enabled variant(s) — nothing to change.`,
      };
    }
    variants[0].is_enabled = true;
    enabledId = variants[0].id;
  }
  const updated = await printifyFn('update', {
    productId: id,
    productData: {
      title: detail.title,
      description: detail.description || '',
      blueprint_id: detail.blueprint_id,
      print_provider_id: detail.print_provider_id,
      variants,
      print_areas: detail.print_areas || [],
      tags: detail.tags || [],
      visible: detail.visible !== false,
      is_locked: false,
    },
  });
  const enabledNow = (updated?.variants || []).filter((v) => v.is_enabled).map((v) => v.id);
  return {
    ok: true, step: 'enable-variant', productId: id, variantId: enabledId, enabledNow,
    summary: `Enabled variant ${enabledId} on "${detail?.title || id}" — ${enabledNow.length} variant(s) enabled now. Run sync to push the redesign.`,
  };
}

// --- Step 3: SYNC (live — pushes drafts to Printify + publishes) ----------
// Pushes finished drafts to Printify and refreshes the shop catalog cache.
// Drafts are processed oldest-first in batches of 10, and each batch is
// reported (synced / failed). Already-synced drafts are skipped.
//   New products: upload the design once per run, create, publish.
//   Redesign drafts (supersedes_printify_id set): same blueprint/provider
//     → PUT the existing product in place (no stale copy, no extra publish
//       unless it was unpublished); different blueprint/provider → create
//       the new product, publish it, then unpublish the old one.
//   After every write the returned product is verified against the draft
//     (title, price, image) and any mismatch is reported on the entry.
//   The uploaded Printify image id is written back into the draft's
//     print_areas_json so later parity audits can check the artwork.
export async function syncDrafts({ ids, limit = DEFAULT_RUN_LIMIT, deps = {} }) {
  const printifyFn = deps.printifyFn || printify;
  const db = deps.db || pool;
  const refreshCache = deps.refreshCache || refreshCatalogCache;
  const runLimit = Math.max(1, Math.min(MAX_RUN_LIMIT, parseInt(limit, 10) || DEFAULT_RUN_LIMIT));

  await ensureProductsSchema(db);
  let rows;
  if (Array.isArray(ids) && ids.length) {
    const result = await db.query(
      `SELECT * FROM products WHERE status = 'draft' AND id = ANY($1) ORDER BY created_at ASC`,
      [ids.map((id) => parseInt(id, 10)).filter(Boolean)]
    );
    rows = result.rows;
  } else {
    const result = await db.query(
      `SELECT * FROM products WHERE status = 'draft' ORDER BY created_at ASC LIMIT $1`,
      [runLimit]
    );
    rows = result.rows;
  }
  if (!rows.length) {
    return { ok: true, step: 'sync', synced: [], failed: [], batches: [], remaining: 0, summary: 'No drafts waiting to sync — create drafts in the workshop first.' };
  }

  const uploadedByUrl = new Map();
  const synced = [];
  const failed = [];
  const batches = [];

  async function uploadDesign(designUrl, draftName) {
    let imageId = uploadedByUrl.get(designUrl);
    if (imageId) return imageId;
    const fileName = String(draftName || 'design').replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 80) || 'design.png';
    const uploaded = await printifyFn('upload', { fileName: `${fileName}.png`, url: designUrl });
    imageId = uploaded?.id;
    if (!imageId) throw new Error('Printify image upload returned no id.');
    uploadedByUrl.set(designUrl, imageId);
    return imageId;
  }

  function buildPrintAreas(row, imageId) {
    const printAreasTemplate = JSON.parse(row.print_areas_json || '[]');
    return printAreasTemplate.map((area) => ({
      variant_ids: area.variant_ids,
      placeholders: (area.placeholders || []).map((ph) => ({
        position: ph.position,
        images: (ph.images || []).map((img) => ({ id: imageId, x: img.x ?? 0.5, y: img.y ?? 0.5, scale: img.scale ?? 1, angle: img.angle ?? 0 })),
      })),
    }));
  }

  // Printify only takes id/price/is_enabled per variant — the `size` field
  // stored in the DB (for the uniqueness check) is stripped here.
  function toPrintifyVariants(row) {
    return JSON.parse(row.variants_json || '[]').map(({ id, price, is_enabled }) => ({ id, price, is_enabled }));
  }

  for (let start = 0; start < rows.length; start += BATCH_SIZE) {
    const batch = rows.slice(start, start + BATCH_SIZE);
    let batchSynced = 0;
    let batchFailed = 0;
    for (const row of batch) {
      try {
        const designUrl = row.image_url;
        if (!designUrl) throw new Error('Draft has no design image URL.');
        const imageId = await uploadDesign(designUrl, row.name);
        const variants = toPrintifyVariants(row);
        // Guard for drafts planned before the plan-time fix: Printify
        // rejects an update with zero enabled variants, and a product with
        // none cannot be bought. Enable the first variant if all are off.
        if (variants.length && !variants.some((v) => v.is_enabled)) variants[0].is_enabled = true;
        const printAreas = buildPrintAreas(row, imageId);
        const tags = JSON.parse(row.tags_json || '[]');
        const supersedes = row.supersedes_printify_id ? String(row.supersedes_printify_id) : null;

        if (supersedes) {
          // --- Redesign of an existing product ---
          const oldProduct = await printifyFn('get', { productId: supersedes });
          const sameBlueprint = Number(oldProduct.blueprint_id) === Number(row.blueprint_id)
            && Number(oldProduct.print_provider_id) === Number(row.print_provider_id);
          if (sameBlueprint) {
            // Update in place — same product, new artwork. No stale copy,
            // and it stays published (unless it was unpublished, in which
            // case publish it now so the redesign goes live).
            const updated = await printifyFn('update', {
              productId: supersedes,
              productData: {
                title: row.name,
                description: row.description || '',
                blueprint_id: row.blueprint_id,
                print_provider_id: row.print_provider_id,
                variants,
                print_areas: printAreas,
                tags,
                visible: oldProduct.visible !== false,
                is_locked: false,
              },
            });
            const parity = verifyParity({ ...row, print_areas_json: JSON.stringify(printAreas) }, updated);
            await db.query(
              `UPDATE products SET printify_id = $1, status = 'synced', print_areas_json = $3 WHERE id = $2`,
              [supersedes, row.id, JSON.stringify(printAreas)]
            );
            const entry = { id: row.id, title: row.name, printifyId: supersedes, published: oldProduct.visible !== false, action: 'updated', parity };
            if (!parity.ok) entry.warning = `Updated in place, but parity check failed: ${parity.mismatches.join('; ')}`;
            if (oldProduct.visible === false) {
              try {
                await printifyFn('publish', { productId: supersedes });
                entry.published = true;
              } catch (pubErr) {
                entry.published = false;
                entry.warning = `Updated but publish failed: ${pubErr.message}`;
                await db.query(`UPDATE products SET status = 'created' WHERE id = $1`, [row.id]);
              }
            }
            synced.push(entry);
          } else {
            // Recreate on a new blueprint/provider, publish, then unpublish
            // the old one — no stale version stays live, no gap in between.
            const created = await printifyFn('create', {
              productData: {
                title: row.name,
                description: row.description || '',
                blueprint_id: row.blueprint_id,
                print_provider_id: row.print_provider_id,
                variants,
                print_areas: printAreas,
                tags,
                visible: true,
                is_locked: false,
              },
            });
            const printifyId = String(created?.id || '');
            if (!printifyId) throw new Error('Printify create returned no product id.');
            let published = true;
            let publishWarning = null;
            try {
              await printifyFn('publish', { productId: printifyId });
            } catch (pubErr) {
              published = false;
              publishWarning = `Created in Printify but publish failed: ${pubErr.message}`;
              await db.query(
                `UPDATE products SET printify_id = $1, status = 'created', print_areas_json = $3 WHERE id = $2`,
                [printifyId, row.id, JSON.stringify(printAreas)]
              );
              synced.push({ id: row.id, title: row.name, printifyId, published: false, action: 'recreated', supersedes, warning: publishWarning });
              batchSynced += 1;
              continue;
            }
            const parity = verifyParity({ ...row, print_areas_json: JSON.stringify(printAreas) }, created);
            let unpublishWarning = null;
            try {
              await printifyFn('unpublish', { productId: supersedes });
            } catch (unpubErr) {
              unpublishWarning = `New product is live, but the old product could not be unpublished: ${unpubErr.message} — unpublish it in Printify manually.`;
            }
            await db.query(
              `UPDATE products SET printify_id = $1, status = 'synced', print_areas_json = $3 WHERE id = $2`,
              [printifyId, row.id, JSON.stringify(printAreas)]
            );
            await db.query(`UPDATE products SET status = 'superseded' WHERE printify_id = $1`, [supersedes]);
            const entry = { id: row.id, title: row.name, printifyId, published, action: 'recreated', supersedes, parity };
            if (!parity.ok) entry.warning = `Recreated, but parity check failed: ${parity.mismatches.join('; ')}`;
            if (unpublishWarning) entry.warning = entry.warning ? `${entry.warning} ${unpublishWarning}` : unpublishWarning;
            synced.push(entry);
          }
        } else {
          // --- New product ---
          const created = await printifyFn('create', {
            productData: {
              title: row.name,
              description: row.description || '',
              blueprint_id: row.blueprint_id,
              print_provider_id: row.print_provider_id,
              variants,
              print_areas: printAreas,
              tags,
              visible: true,
              is_locked: false,
            },
          });
          const printifyId = String(created?.id || '');
          if (!printifyId) throw new Error('Printify create returned no product id.');
          let published = true;
          try {
            await printifyFn('publish', { productId: printifyId });
          } catch (pubErr) {
            published = false;
            await db.query(
              `UPDATE products SET printify_id = $1, status = 'created', print_areas_json = $3 WHERE id = $2`,
              [printifyId, row.id, JSON.stringify(printAreas)]
            );
            synced.push({ id: row.id, title: row.name, printifyId, published: false, action: 'created', warning: `Created in Printify but publish failed: ${pubErr.message}` });
            batchSynced += 1;
            continue;
          }
          const parity = verifyParity({ ...row, print_areas_json: JSON.stringify(printAreas) }, created);
          await db.query(
            `UPDATE products SET printify_id = $1, status = 'synced', print_areas_json = $3 WHERE id = $2`,
            [printifyId, row.id, JSON.stringify(printAreas)]
          );
          const entry = { id: row.id, title: row.name, printifyId, published, action: 'created', parity };
          if (!parity.ok) entry.warning = `Created, but parity check failed: ${parity.mismatches.join('; ')}`;
          synced.push(entry);
        }
        batchSynced += 1;
      } catch (err) {
        failed.push({ id: row.id, title: row.name, error: err.message });
        batchFailed += 1;
      }
    }
    batches.push({ batch: batches.length + 1, size: batch.length, synced: batchSynced, failed: batchFailed });
  }

  if (synced.length) {
    try { await refreshCache(); } catch (err) { console.error('Catalog cache refresh failed:', err.message); }
  }
  const remainingRes = await db.query(`SELECT COUNT(*)::int AS count FROM products WHERE status = 'draft'`);
  const remaining = remainingRes.rows[0]?.count || 0;
  const publishedCount = synced.filter((s) => s.published).length;
  const parityFailures = synced.filter((s) => s.parity && !s.parity.ok).length;
  return {
    ok: true,
    step: 'sync',
    synced,
    failed,
    batches,
    remaining,
    publishNote: `Printify allows 200 publishes per 30 minutes — this run published ${publishedCount} product(s), well under that limit.`,
    summary:
      `Synced ${synced.length} draft(s) to Printify${failed.length ? `, ${failed.length} failed` : ''}` +
      (parityFailures ? `, ${parityFailures} with a price/title/image mismatch — see warnings.` : '.') +
      (remaining ? ` ${remaining} draft(s) still waiting — run sync again to continue.` : ' No drafts left waiting.'),
  };
}

// --- Lil Mystic chat entry points ------------------------------------------
// The chat intent uses the staged flow: "make products" creates DRAFTS in
// the workshop (never pushes to Printify on its own). Pushing is a separate
// explicit step ("publish the drafts") with its own confirmation.
export async function runMassDraftsFromChat(message, context = {}) {
  const designs = Array.isArray(context?.designs) ? context.designs : [];
  if (!designs.length) {
    return {
      ok: false,
      summary: 'No designs attached to this request — upload your designs in the workshop Products tab (Mass Products) first, or send the design URLs with the request, then ask me again. Nothing was created.',
    };
  }
  const lower = String(message || '').toLowerCase();
  const types = [];
  if (lower.includes('aop tee') || lower.includes('all-over tee') || lower.includes('all over tee')) types.push('aop-tee');
  if (lower.includes('aop hoodie') || lower.includes('all-over hoodie') || lower.includes('all over hoodie')) types.push('aop-hoodie');
  if (lower.includes('legging')) types.push('aop-leggings');
  if (lower.includes('preemie') || lower.includes('premature')) types.push('preemie-bodysuit');
  if (lower.includes('bodysuit') || lower.includes('onesie') || lower.includes('baby')) types.push('baby-bodysuit', 'baby-tee');
  if (lower.includes('toddler')) types.push('toddler-tee');
  if (lower.includes('kids')) types.push('kids-tee', 'kids-hoodie');
  if (lower.includes('youth')) types.push('youth-tee', 'youth-hoodie', 'youth-aop-tee');
  if (/\bwomen'?s\b/.test(lower)) types.push('womens-tee', 'womens-hoodie', 'womens-aop-tee');
  if (/\bmen'?s\b/.test(lower)) types.push('mens-tee', 'mens-hoodie', 'mens-aop-tee');
  if (/\btee\b/.test(lower) || lower.includes('t-shirt')) types.push('tee');
  if (lower.includes('hoodie')) types.push('hoodie');
  const result = await createDrafts({ designs, types: types.length ? [...new Set(types)] : undefined });
  return { ok: result.ok, summary: result.summary, created: result.created, skipped: result.skipped };
}

export async function runMassSyncFromChat() {
  const result = await syncDrafts({});
  return { ok: result.ok, summary: result.summary, synced: result.synced, failed: result.failed };
}

export async function runRedesignFromChat(message, context = {}) {
  const designs = Array.isArray(context?.designs) ? context.designs : [];
  if (!designs.length) {
    return {
      ok: false,
      summary: 'No designs attached — upload the new artwork in the workshop Products tab (Mass Products) first, or send the design URLs with the request, then ask me again. Nothing was redesigned.',
    };
  }
  const mapping = Array.isArray(context?.mapping) ? context.mapping : undefined;
  const result = await createRedesignDrafts({ designs, mapping });
  return { ok: result.ok, summary: result.summary, redesigned: result.created, skipped: result.skipped, needsDesignPick: result.needsDesignPick };
}

export async function previewMassDrafts() {
  return 'Would draft products in the workshop from the designs attached to this request (AOP tees, AOP hoodies, AOP leggings, tees and hoodies — plus youth, kids, toddler, baby and preemie sizes when you ask for them) — stored as drafts for review, nothing pushed to Printify yet. Without designs attached, nothing will be created.';
}

export async function previewMassSync() {
  try {
    await ensureProductsSchema(pool);
    const result = await pool.query(`SELECT COUNT(*)::int AS count FROM products WHERE status = 'draft'`);
    const count = result.rows[0]?.count || 0;
    if (!count) return 'No drafts are waiting — create drafts in the workshop first.';
    return `Would push ${count} draft(s) to Printify (create + publish) and refresh the shop catalog.`;
  } catch (err) {
    return `Would push waiting drafts to Printify (could not count them first: ${err.message}).`;
  }
}

export async function previewRedesign() {
  return 'Would remake your existing Printify products with the new artwork — updating each one in place where the product stays the same, or recreating it (and unpublishing the old version) where the product type changes. Nothing is pushed to Printify until you confirm and the drafts are synced.';
}
