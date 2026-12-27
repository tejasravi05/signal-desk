'use strict';

/**
 * Local dev server: serves public/ and mounts api/*.js the way Vercel does.
 * Run: node scripts/dev-server.js  → http://localhost:3000
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, '..');
const API_DIR = path.join(__dirname, '..', 'api');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
};

function shim(res) {
  res.status = (code) => {
    res.statusCode = code;
    return res;
  };
  res.json = (obj) => {
    res.setHeader('content-type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(obj));
  };
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  shim(res);

  if (url.pathname.startsWith('/api/')) {
    const name = url.pathname.replace('/api/', '').replace(/\/$/, '');
    const file = path.join(API_DIR, `${name}.js`);
    if (!fs.existsSync(file)) {
      res.status(404).json({ error: 'no such api route' });
      return;
    }
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', async () => {
      req.body = raw ? raw : undefined;
      req.query = Object.fromEntries(url.searchParams.entries());
      try {
        await require(file)(req, res);
      } catch (err) {
        res.status(500).json({ error: err.message });
      }
    });
    return;
  }

  const rel = url.pathname === '/' ? '/index.html' : url.pathname;
  const file = path.join(PUBLIC_DIR, rel);
  const blocked = ['/api/', '/lib/', '/data/', '/scripts/', '/.git/'].some((p) => rel.startsWith(p));
  if (blocked || !file.startsWith(PUBLIC_DIR) || !fs.existsSync(file)) {
    res.statusCode = 404;
    res.end('not found');
    return;
  }
  res.setHeader('content-type', MIME[path.extname(file)] || 'application/octet-stream');
  fs.createReadStream(file).pipe(res);
});

server.listen(PORT, () => console.log(`signal desk on http://localhost:${PORT}`));
