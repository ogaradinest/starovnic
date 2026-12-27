// Local preview: serves the site exactly as GitHub Pages will (only the public files).
// Usage: node tools/serve.mjs   → http://localhost:8080
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT) || 8080;
const PUBLIC = ['index.html', 'assets/', 'data/', 'photos/'];
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif' };

http.createServer((req, res) => {
  let rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/+/, '') || 'index.html';
  let base = root;
  // STAROVNIC_DATA_DIR: serve data/ from a test folder instead of the real one
  if (process.env.STAROVNIC_DATA_DIR && rel.startsWith('data/')) { base = path.resolve(process.env.STAROVNIC_DATA_DIR); rel = rel.slice(5); }
  const file = path.join(base, rel);
  if (!file.startsWith(base) || !(base !== root || PUBLIC.some((p) => rel === p || rel.startsWith(p))) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404, { 'content-type': 'text/plain' }); return res.end('404');
  }
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' });
  fs.createReadStream(file).pipe(res);
}).listen(PORT, () => console.log(`Previzualizare: http://localhost:${PORT}`));
