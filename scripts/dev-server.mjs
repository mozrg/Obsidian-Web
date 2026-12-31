import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import authHandler from '../api/auth.js';
import vaultHandler from '../api/vault.js';
import notesHandler from '../api/notes.js';
import syncHandler from '../api/sync.js';
import * as aiModule from '../api/ai.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.resolve(__dirname, '..', 'public');

const PORT = Number(process.env.PORT || 3000);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon'
};

const API_ROUTES = {
  '/api/auth': authHandler,
  '/api/vault': vaultHandler,
  '/api/notes': notesHandler,
  '/api/sync': syncHandler
};

const WEB_API_ROUTES = {
  '/api/ai': aiModule
};

async function runWebStandardRoute(mod, req, res, urlObj) {
  const fn = mod[req.method];
  if (typeof fn !== 'function') {
    res.statusCode = 405;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: 'Method not allowed' }));
    return;
  }

  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    if (Array.isArray(v)) headers.set(k, v.join(', '));
    else if (typeof v === 'string') headers.set(k, v);
  }

  let bodyBuf;
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    const chunks = [];
    for await (const c of req) chunks.push(typeof c === 'string' ? Buffer.from(c) : c);
    bodyBuf = Buffer.concat(chunks);
  }

  const abortCtrl = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) abortCtrl.abort();
  });

  const webReq = new Request(urlObj.toString(), {
    method: req.method,
    headers,
    body: bodyBuf && bodyBuf.length ? bodyBuf : undefined,
    signal: abortCtrl.signal
  });

  const webRes = await fn(webReq);
  res.statusCode = webRes.status;
  webRes.headers.forEach((value, key) => {
    res.setHeader(key, value);
  });
  res.flushHeaders?.();

  if (!webRes.body) {
    res.end();
    return;
  }

  const reader = webRes.body.getReader();
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!res.writableEnded) {
        res.write(Buffer.from(value));
      }
    }
  } finally {
    if (!res.writableEnded) res.end();
  }
}

const server = http.createServer(async (req, res) => {
  const urlObj = new URL(req.url, `http://localhost:${PORT}`);
  const pathname = urlObj.pathname;

  if (WEB_API_ROUTES[pathname]) {
    try {
      await runWebStandardRoute(WEB_API_ROUTES[pathname], req, res, urlObj);
    } catch (err) {
      console.error('Unhandled Web API error:', err);
      if (!res.headersSent) {
        res.statusCode = 500;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ error: 'Internal Server Error' }));
      } else if (!res.writableEnded) {
        res.end();
      }
    }
    return;
  }

  if (API_ROUTES[pathname]) {
    try {
      await API_ROUTES[pathname](req, res);
    } catch (err) {
      console.error('Unhandled API error:', err);
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ error: 'Internal Server Error' }));
    }
    return;
  }

  let relPath = pathname === '/' ? '/index.html' : pathname;
  relPath = path.normalize(relPath).replace(/^(\.\.[/\\])+/, '');
  let filePath = path.join(PUBLIC_DIR, relPath);

  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    filePath = path.join(PUBLIC_DIR, 'index.html');
  }

  const ext = path.extname(filePath).toLowerCase();
  res.statusCode = 200;
  res.setHeader('Content-Type', MIME_TYPES[ext] || 'application/octet-stream');
  fs.createReadStream(filePath).pipe(res);
});

server.listen(PORT, () => {
  console.log(`Spirebound Obsidian Web running at http://localhost:${PORT}`);
});
