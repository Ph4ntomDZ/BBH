const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const { URL } = require('node:url');
const { PORT, HOST, IS_PROD, PUBLIC_DIR, UPLOADS_DIR, CMS_UPLOADS_DIR } = require('./config');
const { getDb } = require('../database/database');
const { runMigrations } = require('../scripts/migrate');
const { sendError, isValidHostHeader, getClientIp } = require('./utils/http');
const { logSecurityEvent } = require('./utils/securityLog');
const { getPublicContent } = require('./services/content.service');
const { handleAuthRoutes } = require('./routes/auth.routes');
const { handleProductRoutes } = require('./routes/product.routes');
const { handleCartRoutes } = require('./routes/cart.routes');
const { handleOrderRoutes } = require('./routes/order.routes');
const { handleAccountRoutes } = require('./routes/account.routes');
const { handleAdminRoutes } = require('./routes/admin.routes');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
};

const PAGE_ROUTES = {
  '/': 'index.html',
  '/index.html': 'index.html',
  '/login': 'login.html',
  '/login.html': 'login.html',
  '/register': 'register.html',
  '/register.html': 'register.html',
  '/account': 'account.html',
  '/account.html': 'account.html',
  '/admin': 'admin.html',
  '/admin.html': 'admin.html',
};

const ALLOWED_METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'DELETE']);
const FORBIDDEN_PATH_RE = /(?:^|\/)\.|(?:\.(?:db|db-wal|db-shm|sqlite|sqlite3|sql|bak|log|env|ini|yml|yaml|toml|md|sh|ps1|bat|cmd))$/i;

function setSecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  res.setHeader('X-Powered-By', '');
  res.removeHeader('X-Powered-By');
  if (IS_PROD) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
}

function buildHtmlCsp(nonce) {
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}'`,
    "style-src 'self' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' https://images.unsplash.com blob:",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'self'",
  ].join('; ');
}

function hasUnsafePathChars(rawUrl, pathname) {
  const raw = String(rawUrl || '');
  if (
    raw.includes('\0') ||
    /%00/i.test(raw) ||
    /%2500/i.test(raw) ||
    raw.includes('\\') ||
    /%5c/i.test(raw) ||
    /%255c/i.test(raw)
  ) {
    return true;
  }
  if (/\.{2}/.test(pathname) || /%2e%2e/i.test(raw) || /%252e/i.test(raw)) {
    return true;
  }
  return false;
}

function serveFileSafe(res, baseDir, relPath, cacheControl = 'no-cache') {
  const cleanRel = relPath.replace(/^\/+/, '');
  if (!cleanRel || FORBIDDEN_PATH_RE.test(cleanRel)) {
    return false;
  }
  const resolvedBase = path.resolve(baseDir);
  const target = path.resolve(resolvedBase, cleanRel);

  if (target !== resolvedBase && !target.startsWith(resolvedBase + path.sep)) {
    sendError(res, 403, 'Accès interdit.');
    return true;
  }

  if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) {
    return false;
  }

  const ext = path.extname(target).toLowerCase();
  const mime = MIME_TYPES[ext] || 'application/octet-stream';
  const data = fs.readFileSync(target);
  res.writeHead(200, {
    'Content-Type': mime,
    'Content-Length': data.length,
    'Cache-Control': cacheControl,
  });
  res.end(data);
  return true;
}

function serveUploadedImage(res, pathname, prefix, baseDir) {
  if (!pathname.startsWith(prefix)) return false;
  const fileRel = pathname.slice(prefix.length);
  if (/^[a-f0-9]{16,64}\.(jpg|png|webp)$/.test(fileRel)) {
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; img-src 'self'; style-src 'none'; script-src 'none'; sandbox"
    );
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    if (serveFileSafe(res, baseDir, fileRel, 'public, max-age=604800')) return true;
  }
  sendError(res, 404, 'Image introuvable.');
  return true;
}

function serveHtmlWithCms(res, db, relPath) {
  const target = path.resolve(PUBLIC_DIR, relPath);
  if (!fs.existsSync(target)) return false;
  let html = fs.readFileSync(target, 'utf8');
  const nonce = crypto.randomBytes(16).toString('base64');
  try {
    const cms = getPublicContent(db);
    const json = JSON.stringify(cms).replace(/</g, '\\u003c');
    html = html.replace('</head>', `<script nonce="${nonce}">window.__BBH_CMS__=${json};</script>\n</head>`);
  } catch { /* Fallback to client fetch if needed */ }
  const buf = Buffer.from(html, 'utf8');
  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Length': buf.length,
    'Cache-Control': 'no-store',
    'Content-Security-Policy': buildHtmlCsp(nonce),
  });
  res.end(buf);
  return true;
}

function createAppServer(db) {
  const server = http.createServer(async (req, res) => {
    setSecurityHeaders(res);

    try {
      if (!ALLOWED_METHODS.has(req.method)) {
        sendError(res, 405, 'Méthode non autorisée.');
        return;
      }

      const hostHeader = req.headers.host;
      if (hostHeader !== undefined && !isValidHostHeader(hostHeader)) {
        logSecurityEvent('HOST_HEADER_REJECT', { ip: getClientIp(req), host: String(hostHeader) });
        sendError(res, 400, 'En-tête Host invalide.');
        return;
      }

      let parsedUrl;
      try {
        parsedUrl = new URL(req.url || '/', `http://${hostHeader || 'localhost'}`);
      } catch {
        sendError(res, 400, 'URL de requête invalide.');
        return;
      }

      const pathname = decodeURIComponent(parsedUrl.pathname);
      const searchParams = parsedUrl.searchParams;

      if (hasUnsafePathChars(req.url, pathname)) {
        logSecurityEvent('UNSAFE_PATH_BLOCK', { ip: getClientIp(req), path: pathname });
        sendError(res, 403, 'Chemin interdit.');
        return;
      }

      if (pathname.startsWith('/api/')) {
        res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
        const handled =
          (await handleAuthRoutes(db, req, res, pathname)) ||
          (await handleProductRoutes(db, req, res, pathname, searchParams)) ||
          (await handleCartRoutes(db, req, res, pathname)) ||
          (await handleOrderRoutes(db, req, res, pathname)) ||
          (await handleAccountRoutes(db, req, res, pathname)) ||
          (await handleAdminRoutes(db, req, res, pathname, searchParams));

        if (!handled && !res.headersSent) {
          sendError(res, 404, 'Point de terminaison API introuvable.');
        }
        return;
      }

      if (req.method !== 'GET' && req.method !== 'HEAD') {
        sendError(res, 405, 'Méthode non autorisée.');
        return;
      }

      if (FORBIDDEN_PATH_RE.test(pathname)) {
        logSecurityEvent('FORBIDDEN_FILE_PROBE', { ip: getClientIp(req), path: pathname });
        sendError(res, 403, 'Accès interdit.');
        return;
      }

      if (serveUploadedImage(res, pathname, '/uploads/products/', UPLOADS_DIR)) return;
      if (serveUploadedImage(res, pathname, '/uploads/cms/', CMS_UPLOADS_DIR)) return;

      if (PAGE_ROUTES[pathname]) {
        if (serveHtmlWithCms(res, db, PAGE_ROUTES[pathname])) return;
      }

      if (serveFileSafe(res, PUBLIC_DIR, pathname, 'no-cache')) return;

      sendError(res, 404, 'Page introuvable.');
    } catch (err) {
      const status = err instanceof URIError ? 400 : err.statusCode || 500;
      const msg = status >= 500 ? 'Erreur interne du serveur.' : err.message;
      if (status >= 500) console.error('[SERVER ERROR]', err.message);
      if (status === 413 && !res.headersSent) {
        res.setHeader('Connection', 'close');
      }
      if (!res.headersSent) {
        sendError(res, status, msg);
      } else {
        res.end();
      }
    }
  });

  // Harden Node HTTP server against Slowloris / header floods / hung sockets
  server.requestTimeout = 30_000;
  server.headersTimeout = 10_000;
  server.keepAliveTimeout = 5_000;
  server.maxHeadersCount = 64;
  return server;
}

if (require.main === module) {
  const db = getDb();
  runMigrations(db);
  const server = createAppServer(db);
  server.listen(PORT, HOST, () => {
    console.log(`BBH Linge de Maison démarré sur http://${HOST}:${PORT}`);
  });
}

module.exports = { createAppServer };
