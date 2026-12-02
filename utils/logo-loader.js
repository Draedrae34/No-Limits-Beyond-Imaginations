import fs from 'fs';
import path from 'path';

const LOGO_MANIFEST_PATH = path.join(process.cwd(), 'public', 'logo-manifest.json');
// Logos are served by Vercel from public/Logo_N_Galaxy_Fill_Space/ at the
// site root. The manifest stores URLs as /public/Logo_N_Galaxy_Fill_Space/...
// which 404s, so normalize to absolute site URLs (the store-fix branch's
// URL fix, applied to main's manifest-based loader). PUBLIC_SITE_URL
// overrides the base when set.
const SITE_URL = (process.env.PUBLIC_SITE_URL || 'https://no-limits-beyond-limitations.vercel.app').replace(/\/$/, '');

function loadManifest() {
  try {
    const raw = fs.readFileSync(LOGO_MANIFEST_PATH, 'utf8');
    const manifest = JSON.parse(raw);
    if (!Array.isArray(manifest)) return [];
    return manifest.filter(item => item && item.file && item.publicUrl);
  } catch (err) {
    console.error('Logo manifest load failed:', err.message);
    return [];
  }
}

// The manifest stores publicUrl as /public/Logo_N_Galaxy_Fill_Space/<file>.
// Vercel serves public/ at the site root, so the working path drops the
// /public prefix; make it absolute so Printify can fetch it.
function toSiteUrl(publicUrl) {
  const pathPart = String(publicUrl || '').replace(/^\/public(?=\/)/, '');
  return `${SITE_URL}${pathPart.startsWith('/') ? pathPart : `/${pathPart}`}`;
}

export function loadLogos() {
  const logos = loadManifest().map(logo => ({
    ...logo,
    publicUrl: toSiteUrl(logo.publicUrl),
  }));
  const baseUrl = process.env.BLOB_BASE_URL?.trim();
  if (!baseUrl) return logos;

  const normalizedBase = baseUrl.replace(/\/$/, '');
  return logos.map(logo => ({
    ...logo,
    publicUrl: `${normalizedBase}/${encodeURIComponent(path.basename(logo.file))}`,
  }));
}

export function getLogoByName(name) {
  const logos = loadLogos();
  return logos.find(l => l.name.toLowerCase().includes(name.toLowerCase()));
}

export function getThemeAssets() {
  const logos = loadLogos();
  return logos.filter(asset => asset.sourceDir.includes('galaxy-theme-assets'));
}

export function getLogoNames() {
  const logos = loadLogos();
  return logos.map(l => l.name);
}
