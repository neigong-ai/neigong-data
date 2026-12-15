import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { Context } from '@deepseek-ai/cordis';
import WebServer from '@deepseek-ai/dsh-host-webserver';
import ToolsService from '@deepseek-ai/dsh-tools';
import * as NativeToolExecutor from '@deepseek-ai/dsh-tool-executor-native';
import SystemPrompt from '@deepseek-ai/dsh-system-prompt';
import LlmRuntime from '@deepseek-ai/dsh-llm';
import SessionProjection from '@deepseek-ai/dsh-session-projection';
import SessionStore from '@deepseek-ai/dsh-session';
import AgentRegistry from '@deepseek-ai/dsh-agent';
import AgentLoop from '@deepseek-ai/dsh-agent-loop';

import { ensureCoreSchema, SCHEMA_VERSION } from '../core/schema.js';
import { createIdentityPlugin } from '../core/auth.js';
import { httpRoutesPlugin, createStaticWebuiPlugin, ok } from '../core/http.js';
import {
  normalizeExtensions,
  collectReservedPrefixes,
  loadConfiguredExtensions,
  createExtensionsPlugin,
} from '../core/extensions.js';
import { createNeiGongAgentPlugin } from '../engines/dsh-runtime.js';
import { createAuthAdminApiPlugin } from '../api/auth-admin.js';
import { createDatasourcesSemanticsApiPlugin } from '../api/datasources-semantics.js';
import { createKnowledgeChatApiPlugin } from '../api/knowledge-chat.js';
import { createOpenApiPlugin } from '../api/openapi.js';

const { Pool } = pg;

export const PACKAGE_ROOT = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
export const DEFAULT_WEBUI_DIST = path.join(PACKAGE_ROOT, 'webui', 'dist');
export const DEFAULT_STORAGE_DIR = path.join(PACKAGE_ROOT, '.local', 'uploads');

function waitForPort(ctx, timeoutMs = 8000) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const check = () => {
      const ws = ctx.get('webServer');
      if (ws && typeof ws.port === 'number' && ws.port > 0) {
        return resolve(ws.port);
      }
      if (Date.now() - started > timeoutMs) {
        return reject(new Error('Timed out waiting for DSH WebServer port to bind'));
      }
      setTimeout(check, 25);
    };
    check();
  });
}

export async function createHost(options = {}) {
  const host = options.host || process.env.NEIGONG_HOST || '127.0.0.1';
  const port = Number(options.port ?? process.env.NEIGONG_PORT ?? 8094);
  const jwtSecret = options.jwtSecret || process.env.NEIGONG_JWT_SECRET || 'neigong-data-oss-secret-change-me';
  const databaseUrl = options.databaseUrl || process.env.NEIGONG_DATABASE_URL || process.env.DATABASE_URL;
  const distDir = options.webuiDist || process.env.NEIGONG_WEBUI_DIST || DEFAULT_WEBUI_DIST;
  const storageDir = options.storageDir || process.env.NEIGONG_STORAGE_DIR || DEFAULT_STORAGE_DIR;
  const serviceLabel = options.serviceLabel || 'NeiGong-Data';

  fs.mkdirSync(storageDir, { recursive: true });

  const ownsPool = !options.pool;
  const pool = options.pool || new Pool({ connectionString: databaseUrl });

  await ensureCoreSchema(pool);

  const envExtensions = options.loadEnvExtensions === false ? [] : await loadConfiguredExtensions(process.env);
  const extensions = normalizeExtensions([...(options.extensions || []), ...envExtensions]);
  const reservedPrefixes = collectReservedPrefixes(extensions);

  const ctx = new Context();
  const mountedFibers = [];
  const mount = (plugin, config) => {
    const fiber = config === undefined ? ctx.plugin(plugin) : ctx.plugin(plugin, config);
    if (fiber) mountedFibers.push(fiber);
    return fiber;
  };

  // 1. Official DeepSeek DSH Cordis Kernel (MIT)
  mount(SessionProjection);
  mount(SessionStore);
  mount(LlmRuntime);
  mount(SystemPrompt);
  mount(ToolsService);
  mount(NativeToolExecutor);
  mount(AgentRegistry);
  mount(AgentLoop);
  const wsFiber = mount(WebServer, { host, port, compression: 'none' });

  // 2. NeiGong-Data Core Services
  mount(createIdentityPlugin({ pool, secret: jwtSecret }));
  mount(httpRoutesPlugin);
  mount(createNeiGongAgentPlugin({ pool, storageDir }));

  // 3. Health & Metadata Endpoints
  mount({
    name: 'neigong-health',
    inject: ['webServer', 'httpRoutes'],
    apply(inner) {
      const handler = async (_req, res) => {
        const dbCheck = await pool.query('SELECT 1 AS ok');
        return ok(res, {
          status: 'ok',
          service: serviceLabel,
          schema_version: SCHEMA_VERSION,
          db: dbCheck.rows[0]?.ok === 1 ? 'connected' : 'error',
          extensions: extensions.map((e) => ({ id: e.id, name: e.name, version: e.version })),
          dsh_kernel: {
            tools: Boolean(inner.get('tools')),
            agent_loop: Boolean(inner.get('agentLoop')),
            sessions: Boolean(inner.get('sessions')),
          },
        });
      };
      inner.effect(() => inner.webServer.register({ kind: 'exact', path: '/health', handler }), 'neigong.health.exact');
      inner.effect(() => inner.httpRoutes.register('GET', '/api/health', handler), 'neigong.health.api');
    },
  });

  // 4. Clean-Room Domain REST APIs
  mount(createAuthAdminApiPlugin({ pool }));
  mount(createDatasourcesSemanticsApiPlugin({ pool, storageDir }));
  mount(createKnowledgeChatApiPlugin({ pool, storageDir }));
  mount(createOpenApiPlugin({ pool }));

  // Wait for core services (webServer, identity, httpRoutes, tools, neigongAgent) before mounting extensions
  for (const fiber of mountedFibers) {
    if (fiber && typeof fiber.await === 'function') {
      await fiber.await();
    }
  }

  // 5. Open Extension Registry & Extension Plugins (e.g., neigong-data-hr)
  const extRegFiber = mount(createExtensionsPlugin({ extensions }));
  if (extRegFiber && typeof extRegFiber.await === 'function') await extRegFiber.await();
  for (const ext of extensions) {
    if (typeof ext.register === 'function') {
      const maybeFiber = await ext.register({ ctx, pool, options });
      if (maybeFiber) {
        mountedFibers.push(maybeFiber);
        if (typeof maybeFiber.await === 'function') await maybeFiber.await();
      }
    }
  }

  // 6. Static SPA WebUI Fallback (serves /index.html for client-side routes)
  const staticFiber = mount(createStaticWebuiPlugin({ distDir, reservedPrefixes }));
  if (staticFiber && typeof staticFiber.await === 'function') await staticFiber.await();

  const boundPort = await waitForPort(ctx);
  const protocol = ctx.webServer.protocol || 'http:';
  const url = `${protocol}//${host}:${boundPort}`;

  let closed = false;
  async function close() {
    if (closed) return;
    closed = true;
    for (const fiber of [...mountedFibers].reverse()) {
      try {
        if (typeof fiber.dispose === 'function') await fiber.dispose();
        else if (typeof fiber._unload === 'function') await fiber._unload();
      } catch {
        // ignore shutdown errors on individual fibers
      }
    }
    try {
      if (typeof ctx.fiber?._unload === 'function') await ctx.fiber._unload();
    } catch {
      // ignore
    }
    if (ownsPool) {
      await pool.end();
    }
  }

  return {
    ctx,
    pool,
    host,
    port: boundPort,
    url,
    extensions,
    serviceLabel,
    close,
  };
}
