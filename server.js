'use strict';
/*
 * Hisaab server — zero dependencies, plain Node.js.
 * Serves the web app from /public and a small JSON API backed by mock data.
 * Starts without any .env file and without any API keys.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { createStore } = require('./src/store');
const sarvam = require('./src/sarvam');

// Optional .env support (never required). Values already in the environment win.
(function loadEnv() {
  const envPath = path.join(__dirname, '.env');
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
})();

const PORT = parseInt(process.env.PORT || '3000', 10);
const HOST = process.env.HOST || '0.0.0.0';
const PUBLIC_DIR = path.join(__dirname, 'public');
const MAX_BODY = 32 * 1024;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json'
};

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' });
  res.end(body);
}

function readRaw(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(new Error('too_large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new Error('too_large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch (e) {
        reject(new Error('bad_json'));
      }
    });
    req.on('error', reject);
  });
}

function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/') rel = '/index.html';
  const filePath = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!filePath.startsWith(PUBLIC_DIR + path.sep)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  fs.stat(filePath, (err, st) => {
    if (err || !st.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-cache'
    });
    fs.createReadStream(filePath).pipe(res);
  });
}

function createServer(store) {
  const db = store || createStore();

  async function handleApi(req, res, url) {
    const route = req.method + ' ' + url.pathname;
    if (route === 'POST /api/stt') {
      // Optional Sarvam speech-to-text. Without a key, the browser handles speech.
      if (!sarvam.config().enabled) return sendJson(res, 503, { error: 'key_not_set', message: 'SARVAM_API_KEY is not set. Using browser speech recognition instead.' });
      const audio = await readRaw(req, sarvam.MAX_AUDIO_BYTES);
      try {
        const r = await sarvam.transcribe(audio, req.headers['content-type'], db, url.searchParams.get('lang'));
        return sendJson(res, 200, Object.assign({ engine: 'sarvam' }, r));
      } catch (e) {
        return sendJson(res, e.status || 502, { error: e.message, detail: e.detail });
      }
    }
    const body = req.method === 'POST' ? await readBody(req) : {};
    switch (route) {
      case 'GET /api/health':
        return sendJson(res, 200, { ok: true });
      case 'GET /api/config':
        return sendJson(res, 200, {
          appName: 'Hisaab',
          keysRequired: false,
          sarvam: { enabled: sarvam.config().enabled, model: sarvam.config().model },
          note: 'Works with no keys using the browser\'s speech recognition. Set SARVAM_API_KEY to use Sarvam speech recognition.'
        });
      case 'GET /api/demo/callers':
        return sendJson(res, 200, { callers: db.demoCallers() });
      case 'POST /api/verify-card':
        return sendJson(res, 200, db.verifyCard(body.card));
      case 'POST /api/verify-name':
        return sendJson(res, 200, db.verifyName(body.card, body.name));
      case 'GET /api/household': {
        const h = db.getHousehold(url.searchParams.get('token'));
        return h ? sendJson(res, 200, h) : sendJson(res, 401, { error: 'not_verified' });
      }
      case 'POST /api/complaints': {
        const r = db.fileComplaint(body.token, body);
        if (r.error === 'not_verified') return sendJson(res, 401, r);
        if (r.error) return sendJson(res, 400, r);
        return sendJson(res, 201, r);
      }
      case 'POST /api/translate':
      case 'POST /api/tts': {
        try {
          const r = route === 'POST /api/translate'
            ? await sarvam.translate(body.text, body.source, body.target)
            : await sarvam.speak(body.text, body.lang);
          return sendJson(res, 200, r);
        } catch (e) {
          return sendJson(res, e.status || 502, { error: e.message, detail: e.detail });
        }
      }
      case 'GET /api/complaints/slip': {
        const c = db.getComplaint(url.searchParams.get('token'), url.searchParams.get('id'));
        return c ? sendJson(res, 200, c) : sendJson(res, 404, { error: 'not_found' });
      }
      case 'GET /api/officials/summary':
        return sendJson(res, 200, db.officialsSummary());
      case 'GET /api/complaints': {
        const list = db.listComplaints(url.searchParams.get('token'));
        return list ? sendJson(res, 200, { complaints: list }) : sendJson(res, 401, { error: 'not_verified' });
      }
      default:
        return sendJson(res, 404, { error: 'not_found' });
    }
  }

  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    try {
      if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
      if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 405, { error: 'method_not_allowed' });
      return serveStatic(req, res, url.pathname);
    } catch (e) {
      const status = e.message === 'too_large' ? 413 : e.message === 'bad_json' ? 400 : 500;
      if (!res.headersSent) sendJson(res, status, { error: e.message || 'server_error' });
    }
  });
}

if (require.main === module) {
  const server = createServer();
  server.listen(PORT, HOST, () => {
    console.log(`Hisaab is running on http://localhost:${PORT}`);
  });
  const stop = () => server.close(() => process.exit(0));
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

module.exports = { createServer };
