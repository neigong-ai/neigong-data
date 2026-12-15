import { existsSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ok, fail, serveStaticFile } from './http.js';

export function normalizeExtensions(list = []) {
  if (!Array.isArray(list)) return [];
  return list.filter((ext) => ext && typeof ext === 'object' && typeof ext.id === 'string' && ext.id.trim());
}

export function collectReservedPrefixes(extensions = []) {
  const out = [];
  for (const ext of normalizeExtensions(extensions)) {
    if (Array.isArray(ext.reservedPrefixes)) {
      for (const pfx of ext.reservedPrefixes) {
        if (typeof pfx === 'string' && pfx.startsWith('/')) out.push(pfx);
      }
    }
  }
  return out;
}

export async function loadConfiguredExtensions(env = process.env) {
  const raw = String(env.NEIGONG_DATA_EXTENSIONS || '').trim();
  if (!raw) return [];
  const specs = raw.split(',').map((s) => s.trim()).filter(Boolean);
  const loaded = [];
  for (const spec of specs) {
    const url = spec.startsWith('file://') ? spec : pathToFileURL(resolve(spec)).href;
    const mod = await import(url);
    const ext = mod.default || mod.extension || mod.hrExtension;
    if (ext) loaded.push(ext);
  }
  return normalizeExtensions(loaded);
}

export function createExtensionsPlugin({ extensions = [] } = {}) {
  const list = normalizeExtensions(extensions);
  return {
    name: 'neigong-data-extensions',
    inject: ['webServer', 'httpRoutes', 'identity'],
    apply(ctx) {
      const uiApps = list.flatMap((ext) =>
        (Array.isArray(ext.uiApps) ? ext.uiApps : []).map((app) => ({
          ...app,
          extensionId: ext.id,
          extensionVersion: ext.version || '1.0.0',
        })),
      );

      ctx.effect(
        () => ctx.httpRoutes.register('GET', '/api/system/extensions', async (req, res) => {
          await ctx.identity.authenticateRequest(req.headers);
          ok(res, {
            extensions: list.map((e) => ({ id: e.id, name: e.name || e.id, version: e.version || '1.0.0' })),
            apps: uiApps,
          });
        }),
        'neigong.extensions.list',
      );

      for (const ext of list) {
        if (!ext.staticDir || !existsSync(ext.staticDir)) continue;
        const absRoot = resolve(ext.staticDir);
        const prefix = `/extensions/${ext.id}`;
        ctx.effect(
          () => ctx.webServer.register({
            kind: 'prefix',
            path: prefix,
            handler(req, res) {
              const url = new URL(req.url, 'http://localhost');
              const rel = decodeURIComponent(url.pathname.slice(prefix.length)).replace(/^\/+/, '');
              const candidate = resolve(absRoot, rel);
              if (!candidate.startsWith(absRoot) || !existsSync(candidate) || !statSync(candidate).isFile()) {
                fail(res, 404, 'Extension asset not found');
                return;
              }
              serveStaticFile(res, candidate);
            },
          }),
          `neigong.extensions.static.${ext.id}`,
        );
      }
    },
  };
}
