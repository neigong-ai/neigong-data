export { createHost, DEFAULT_WEBUI_DIST, DEFAULT_STORAGE_DIR, PACKAGE_ROOT } from './server/host.js';
export { startCliServer } from './server/cli.js';
export { ensureCoreSchema, CORE_TABLES, SCHEMA_DDL, SCHEMA_VERSION } from './core/schema.js';
export {
  ROLES,
  normalizeRoleCode,
  roleDefinition,
  hashPassword,
  verifyPassword,
  signJwt,
  verifyJwt,
  IdentityService,
} from './core/auth.js';
export {
  normalizeExtensions,
  collectReservedPrefixes,
  loadConfiguredExtensions,
} from './core/extensions.js';
export {
  SUPPORTED_DB_TYPES,
  assertReadOnlySql,
  testConnection,
  runReadOnlyQuery,
  introspectMetadata,
  importTabularToSqlite,
} from './engines/datasource.js';
export {
  DEFAULT_CHUNK_CONFIG,
  normalizeChunkConfig,
  parseDocument,
  buildPageIndexTree,
  chunkPages,
  embedTexts,
  hybridRankChunks,
  scoreTextRelevance,
} from './engines/pageindex.js';
