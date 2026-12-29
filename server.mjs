/**
 * Zero-dependency 100% local loopback HTTP server for LittleVoice Baby Cam.
 * - Binds strictly to 127.0.0.1 (never exposed to Wi-Fi / LAN / internet).
 * - Sends strict Content-Security-Policy with `connect-src 'none'` so the
 *   browser itself blocks any outbound network call.
 */

import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HOST = '127.0.0.1';
const PORT = Number(process.env.PORT) || 8787;
const ROOT_DIR = path.dirname(fileURLToPath(import.meta.url));

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

const STRICT_CSP = [
  "default-src 'self'",
  "connect-src 'none'",
  "worker-src 'self'",
  "manifest-src 'self'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "style-src 'self' 'unsafe-inline'",
  "script-src 'self'",
  "font-src 'self'",
  "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');

// Service worker requires same-origin connect-src ONLY to pre-cache static files
const SW_CSP = "default-src 'self'; connect-src 'self'; script-src 'self';";

const ALLOWED_STATIC = new Set([
  'index.html',
  'styles.css',
  'manifest.webmanifest',
  'sw.js',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'js/app.js',
  'js/cryAnalyzer.js',
  'js/demoSimulator.js',
  'js/recorder.js',
  'js/speechTracker.js',
  'js/storage.js',
]);

const server = http.createServer(async (req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Method Not Allowed');
    return;
  }

  const rawUrl = (req.url || '/').split('?')[0];
  let relPath = rawUrl === '/' ? 'index.html' : decodeURIComponent(rawUrl).replace(/^\/+/, '');
  relPath = path.posix.normalize(relPath);

  if (!ALLOWED_STATIC.has(relPath)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
    return;
  }

  const fullPath = path.join(ROOT_DIR, relPath);
  const ext = path.extname(fullPath).toLowerCase();

  try {
    const content = await fs.readFile(fullPath);
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Content-Security-Policy': relPath === 'sw.js' ? SW_CSP : STRICT_CSP,
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Cache-Control': 'no-store',
    });
    if (req.method === 'HEAD') {
      res.end();
    } else {
      res.end(content);
    }
  } catch (_) {
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Internal Error');
  }
});

server.listen(PORT, HOST, () => {
  console.log('');
  console.log('  LittleVoice — 100% Offline Local Baby Cam');
  console.log(`  URL:     http://${HOST}:${PORT}`);
  console.log('  Network: Loopback-only (127.0.0.1) + CSP connect-src none');
  console.log('  Privacy: Zero cloud APIs, zero external fonts, zero uploads');
  console.log('  Press Ctrl+C to stop.');
  console.log('');
});
