import { createReadStream, existsSync, statSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { Service } from '@deepseek-ai/cordis';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
};

function compilePattern(pattern) {
  const keys = [];
  const escaped = pattern
    .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
    .replace(/:([A-Za-z0-9_]+)/g, (_, key) => {
      keys.push(key);
      return '([^/]+)';
    });
  return { regex: new RegExp(`^${escaped}$`), keys };
}

export function sendJson(res, status, payload) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(JSON.stringify(payload));
}

export const ok = (res, data = null, message = '操作成功', status = 200) =>
  sendJson(res, status, { success: true, message, data });

export const fail = (res, status, message) =>
  sendJson(res, status, { success: false, message, data: null });

export async function readJsonBody(req, maxBytes = 8 * 1024 * 1024) {
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > maxBytes) {
      throw Object.assign(new Error('请求体过大'), { status: 413 });
    }
  }
  if (!raw.trim()) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw Object.assign(new Error('JSON 请求格式无效'), { status: 422 });
  }
}

export class HttpRoutesService extends Service {
  constructor(ctx) {
    super(ctx, 'httpRoutes');
    this.routes = [];
    this.ctx.effect(() => this.ctx.webServer.register({
      kind: 'prefix',
      path: '/api',
      handler: (req, res) => this.dispatch(req, res),
    }), 'neigong.httpRoutes.prefix');
  }

  register(method, pattern, handler) {
    const entry = {
      method: method.toUpperCase(),
      pattern,
      ...compilePattern(pattern),
      handler,
    };
    this.routes.push(entry);
    return () => {
      const idx = this.routes.indexOf(entry);
      if (idx >= 0) this.routes.splice(idx, 1);
    };
  }

  async dispatch(req, res) {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'access-control-allow-origin': '*',
        'access-control-allow-methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
        'access-control-allow-headers': 'Content-Type,Authorization,X-API-Key',
      });
      res.end();
      return;
    }
    const url = new URL(req.url, 'http://localhost');
    const pathname = url.pathname;
    const method = (req.method || 'GET').toUpperCase();
    for (const route of this.routes) {
      if (route.method !== method) continue;
      const m = route.regex.exec(pathname);
      if (!m) continue;
      const params = {};
      route.keys.forEach((k, i) => {
        params[k] = decodeURIComponent(m[i + 1]);
      });
      try {
        await route.handler(req, res, params, url);
      } catch (err) {
        if (!res.headersSent) {
          const status = Number.isInteger(err?.status) ? err.status : 500;
          fail(res, status, status >= 500 ? (err?.message || '服务器内部错误') : err.message);
        }
      }
      return;
    }
    fail(res, 404, `接口不存在: ${method} ${pathname}`);
  }
}

export const httpRoutesPlugin = {
  name: 'neigong-data-http-routes',
  inject: ['webServer'],
  apply(ctx) {
    new HttpRoutesService(ctx);
  },
};

export function serveStaticFile(res, filePath) {
  const mime = MIME_TYPES[extname(filePath).toLowerCase()] || 'application/octet-stream';
  res.writeHead(200, { 'content-type': mime, 'cache-control': filePath.endsWith('.html') ? 'no-cache' : 'public, max-age=3600' });
  createReadStream(filePath).pipe(res);
}

export function createStaticWebuiPlugin({ distDir, reservedPrefixes = [] }) {
  return {
    name: 'neigong-data-static-webui',
    inject: ['webServer'],
    apply(ctx) {
      if (!distDir || !existsSync(distDir)) return;
      const absDist = resolve(distDir);
      const indexHtml = join(absDist, 'index.html');
      ctx.effect(() => ctx.webServer.registerFallback((req, res) => {
        const url = new URL(req.url, 'http://localhost');
        const p = url.pathname;
        if (p.startsWith('/api/') || p === '/api' || p.startsWith('/extensions/') || reservedPrefixes.some((pfx) => p.startsWith(pfx))) {
          fail(res, 404, 'Not Found');
          return;
        }
        const rel = p === '/' ? 'index.html' : p.replace(/^\/+/, '');
        const candidate = resolve(absDist, rel);
        if (candidate.startsWith(absDist) && existsSync(candidate) && statSync(candidate).isFile()) {
          serveStaticFile(res, candidate);
          return;
        }
        if (existsSync(indexHtml)) {
          serveStaticFile(res, indexHtml);
          return;
        }
        fail(res, 404, 'WebUI not built');
      }), 'neigong.staticWebui');
    },
  };
}
