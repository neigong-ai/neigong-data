import { createHost } from './host.js';

function parseCliArgs(argv = process.argv.slice(2)) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--host' && argv[i + 1]) {
      args.host = argv[++i];
    } else if (token === '--port' && argv[i + 1]) {
      args.port = Number(argv[++i]);
    } else if (token === '--database-url' && argv[i + 1]) {
      args.databaseUrl = argv[++i];
    } else if (token === '--webui-dist' && argv[i + 1]) {
      args.webuiDist = argv[++i];
    }
  }
  return args;
}

export async function startCliServer(options = {}) {
  const cli = parseCliArgs();
  const merged = {
    ...options,
    ...(cli.host ? { host: cli.host } : {}),
    ...(Number.isFinite(cli.port) ? { port: cli.port } : {}),
    ...(cli.databaseUrl ? { databaseUrl: cli.databaseUrl } : {}),
    ...(cli.webuiDist ? { webuiDist: cli.webuiDist } : {}),
  };

  const instance = await createHost(merged);
  const label = instance.serviceLabel || 'NeiGong-Data';
  const extNames = instance.extensions.map((e) => e.id).join(', ') || 'none';
  console.log(`[${label}] Clean-Room DSH Server listening at ${instance.url} (extensions: ${extNames})`);

  const shutdown = async (signal) => {
    console.log(`[${label}] Received ${signal}, shutting down...`);
    try {
      await instance.close();
    } finally {
      process.exit(0);
    }
  };

  process.once('SIGINT', () => void shutdown('SIGINT'));
  process.once('SIGTERM', () => void shutdown('SIGTERM'));

  return instance;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  startCliServer().catch((err) => {
    console.error('[NeiGong-Data] Startup failed:', err);
    process.exitCode = 1;
  });
}
