// Minimal Node fallback for server.py (Python not installed on this machine)
const http = require('http');
const fs = require('fs');
const path = require('path');

const APP_DIR = path.resolve(__dirname, '..', '..'); // meditation-app/
const REPO_ROOT = path.resolve(APP_DIR, '..');
const MANIFEST = path.join(APP_DIR, 'outputs', 'master_manifest.json');
const PORT = process.env.PORT || 8888;

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.wav': 'audio/wav', '.mp3': 'audio/mpeg',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
};

http.createServer((req, res) => {
  const p = decodeURIComponent(req.url.split('?')[0]).replace(/\\/g, '/');
  if (p === '/api/sessions') {
    fs.readFile(MANIFEST, (e, d) => {
      res.writeHead(e ? 500 : 200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
      res.end(e ? '{}' : d);
    });
    return;
  }
  if (p === '/' || p === '/index.html') {
    res.writeHead(302, { Location: '/src/web/player.html?mode=journey' });
    res.end();
    return;
  }
  // repo-root exposures (same allowlist as server.py)
  let root = null;
  if (p.startsWith('/public/')) root = path.join(REPO_ROOT, p.replace(/^\//, ''));
  const file = path.join(APP_DIR, p);
  const candidates = root ? [root, file] : [file];
  (function tryNext(i) {
    if (i >= candidates.length) { res.writeHead(404); res.end('not found'); return; }
    const f = candidates[i];
    if (!f.startsWith(APP_DIR) && !f.startsWith(REPO_ROOT)) { tryNext(i + 1); return; }
    fs.readFile(f, (e, d) => {
      if (e) { tryNext(i + 1); return; }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(f).toLowerCase()] || 'application/octet-stream', 'Access-Control-Allow-Origin': '*' });
      res.end(d);
    });
  })(0);
}).listen(PORT, '127.0.0.1', () => console.log(`Serving meditation app at http://127.0.0.1:${PORT}/src/web/player.html`));
