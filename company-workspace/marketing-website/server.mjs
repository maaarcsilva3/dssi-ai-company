import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import nodemailer from 'nodemailer';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.join(__dirname, 'dist');
const PORT = Number(process.env.PORT || 8080);
const BODY_MAX = 16_384;
const RATE_WINDOW_MS = 60 * 60 * 1000;
const RATE_MAX = 5;
const TRUST_PROXY = process.env.TRUST_PROXY === 'true';

const CONTACT_TO = process.env.CONTACT_TO || 'info@ds-solutionsinc.com';

/** @type {Map<string, number[]>} */
const rateBuckets = new Map();

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
};

function securityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
}

function clientIp(req) {
  if (TRUST_PROXY) {
    const cf = req.headers['cf-connecting-ip'];
    if (typeof cf === 'string' && cf.trim()) return cf.trim();
    const xff = req.headers['x-forwarded-for'];
    if (typeof xff === 'string' && xff.trim()) {
      return xff.split(',')[0].trim();
    }
  }
  return req.socket.remoteAddress || 'unknown';
}

function pruneAndCount(ip, now) {
  let times = rateBuckets.get(ip) || [];
  times = times.filter((t) => now - t < RATE_WINDOW_MS);
  rateBuckets.set(ip, times);
  return times.length;
}

function recordHit(ip, now) {
  const times = rateBuckets.get(ip) || [];
  times.push(now);
  rateBuckets.set(ip, times);
}

function isValidEmail(s) {
  if (s.length > 254) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
}

function smtpConfigured() {
  return Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
}

function createTransport() {
  const port = Number(process.env.SMTP_PORT || 587);
  const secure = process.env.SMTP_SECURE === 'true';
  return nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port,
    secure,
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS,
    },
  });
}

function sendJson(res, status, body, extraHeaders = {}) {
  securityHeaders(res);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  for (const [k, v] of Object.entries(extraHeaders)) res.setHeader(k, v);
  res.writeHead(status);
  res.end(JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let tooLarge = false;
    let settled = false;

    const done = (err, value) => {
      if (settled) return;
      settled = true;
      if (err) reject(err);
      else resolve(value);
    };

    req.on('data', (chunk) => {
      if (tooLarge) return;
      const next = size + chunk.length;
      if (next > BODY_MAX) {
        tooLarge = true;
        chunks.length = 0;
        return;
      }
      size = next;
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (tooLarge) {
        done(new Error('BODY_TOO_LARGE'));
        return;
      }
      done(null, Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', (err) => done(err));
  });
}

async function handleContact(req, res) {
  const ip = clientIp(req);
  const now = Date.now();

  let raw;
  try {
    raw = await readBody(req);
  } catch (e) {
    if (e instanceof Error && e.message === 'BODY_TOO_LARGE') {
      sendJson(res, 413, { error: 'Payload too large.' });
      return;
    }
    sendJson(res, 400, { error: 'Invalid request.' });
    return;
  }

  const ctype = req.headers['content-type'] || '';
  if (!ctype.includes('application/json')) {
    sendJson(res, 415, { error: 'Content-Type must be application/json.' });
    return;
  }

  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    sendJson(res, 400, { error: 'Invalid JSON.' });
    return;
  }

  if (data == null || typeof data !== 'object' || Array.isArray(data)) {
    sendJson(res, 400, { error: 'Invalid body.' });
    return;
  }

  const honeypot = String(data.company_website ?? '').trim();
  if (honeypot) {
    sendJson(res, 200, { ok: true });
    return;
  }

  const name = String(data.name ?? '').trim();
  const email = String(data.email ?? '').trim();
  const company = String(data.company ?? '').trim();
  const pain = String(data.pain ?? '').trim();

  if (!name || name.length > 200) {
    sendJson(res, 400, { error: 'Name is required.' });
    return;
  }
  if (!email || !isValidEmail(email)) {
    sendJson(res, 400, { error: 'A valid email is required.' });
    return;
  }
  if (!pain || pain.length > 5000) {
    sendJson(res, 400, { error: 'Please describe your biggest ops blind spot.' });
    return;
  }
  if (company.length > 200) {
    sendJson(res, 400, { error: 'Company name is too long.' });
    return;
  }

  const count = pruneAndCount(ip, now);
  if (count >= RATE_MAX) {
    const times = rateBuckets.get(ip) || [];
    const oldest = times[0] ?? now;
    const retrySec = Math.max(1, Math.ceil((oldest + RATE_WINDOW_MS - now) / 1000));
    sendJson(res, 429, { error: 'Too many requests. Try again later.' }, {
      'Retry-After': String(retrySec),
    });
    return;
  }

  recordHit(ip, now);

  if (!smtpConfigured()) {
    sendJson(res, 503, { error: 'Contact form is temporarily unavailable.' });
    return;
  }

  const from = process.env.SMTP_FROM || process.env.SMTP_USER;
  const subject = `DSSI inquiry — ${company || name}`;
  const text = [
    `Name: ${name}`,
    `Email: ${email}`,
    `Company: ${company || '(not provided)'}`,
    '',
    'Biggest ops blind spot:',
    pain,
  ].join('\n');

  try {
    const transport = createTransport();
    await transport.sendMail({
      from,
      to: CONTACT_TO,
      replyTo: email,
      subject,
      text,
    });
    sendJson(res, 200, { ok: true });
  } catch {
    sendJson(res, 503, { error: 'Could not send your message. Try email instead.' });
  }
}

function resolveStatic(urlPath) {
  const decoded = decodeURIComponent(urlPath.split('?')[0]);
  if (decoded.includes('..')) return null;

  let relative = decoded === '/' ? '/index.html' : decoded;
  if (!relative.endsWith('/') && !path.extname(relative)) {
    const asDir = path.join(DIST, relative, 'index.html');
    if (fs.existsSync(asDir)) return asDir;
  }
  if (relative.endsWith('/')) relative += 'index.html';

  const filePath = path.join(DIST, relative);
  if (!filePath.startsWith(DIST)) return null;
  if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) return filePath;
  return null;
}

function cacheControl(filePath) {
  const rel = path.relative(DIST, filePath).replace(/\\/g, '/');
  if (rel.startsWith('_astro/')) return 'public, max-age=31536000, immutable';
  if (/\.(png|jpg|jpeg|woff2?|svg|ico)$/.test(rel)) return 'public, max-age=86400';
  return 'public, max-age=3600';
}

function serveStatic(req, res, urlPath) {
  const filePath = resolveStatic(urlPath);
  if (!filePath) {
    securityHeaders(res);
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }
  const ext = path.extname(filePath).toLowerCase();
  securityHeaders(res);
  res.setHeader('Content-Type', MIME[ext] || 'application/octet-stream');
  res.setHeader('Cache-Control', cacheControl(filePath));
  res.writeHead(200);
  fs.createReadStream(filePath).pipe(res);
}

const server = http.createServer(async (req, res) => {
  const method = req.method || 'GET';
  const urlPath = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`).pathname;

  if (method === 'GET' && urlPath === '/healthz') {
    securityHeaders(res);
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('ok');
    return;
  }

  if (method === 'POST' && urlPath === '/api/contact') {
    await handleContact(req, res);
    return;
  }

  if (method !== 'GET' && method !== 'HEAD') {
    securityHeaders(res);
    res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Method not allowed');
    return;
  }

  serveStatic(req, res, urlPath);
});

server.listen(PORT, () => {
  console.log(`Listening on ${PORT}`);
});