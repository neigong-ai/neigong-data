export const SCHEMA_VERSION = 'neigong_data_oss_v1';

export const CORE_TABLES = Object.freeze([
  'ng_users',
  'ng_projects',
  'ng_project_members',
  'ng_models',
  'ng_datasources',
  'ng_table_schemas',
  'ng_table_relations',
  'ng_metrics',
  'ng_glossary',
  'ng_sql_examples',
  'ng_memories',
  'ng_benchmarks',
  'ng_agent_settings',
  'ng_knowledge_bases',
  'ng_documents',
  'ng_doc_chunks',
  'ng_sessions',
  'ng_messages',
  'ng_publish_groups',
  'ng_llm_usage',
]);

export const SCHEMA_DDL = `
CREATE TABLE IF NOT EXISTS public.ng_users (
  id TEXT PRIMARY KEY,
  username VARCHAR(64) NOT NULL UNIQUE,
  full_name VARCHAR(120),
  email VARCHAR(160),
  password_hash TEXT NOT NULL,
  is_admin BOOLEAN NOT NULL DEFAULT FALSE,
  can_create_project BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.ng_projects (
  id TEXT PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  description TEXT DEFAULT '',
  created_by TEXT REFERENCES public.ng_users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.ng_project_members (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES public.ng_projects(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES public.ng_users(id) ON DELETE CASCADE,
  role VARCHAR(32) NOT NULL DEFAULT 'viewer',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (project_id, user_id)
);
CREATE INDEX IF NOT EXISTS ix_ng_members_user ON public.ng_project_members(user_id);

CREATE TABLE IF NOT EXISTS public.ng_models (
  id TEXT PRIMARY KEY,
  project_id TEXT REFERENCES public.ng_projects(id) ON DELETE CASCADE,
  name VARCHAR(120) NOT NULL,
  provider VARCHAR(64) NOT NULL DEFAULT 'openai-compatible',
  category VARCHAR(32) NOT NULL DEFAULT 'llm',
  model_name VARCHAR(160) NOT NULL,
  api_base TEXT NOT NULL DEFAULT 'https://api.openai.com/v1',
  api_key TEXT DEFAULT '',
  dimension INTEGER,
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  is_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.ng_datasources (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES public.ng_projects(id) ON DELETE CASCADE,
  name VARCHAR(160) NOT NULL,
  db_type VARCHAR(32) NOT NULL,
  host VARCHAR(255) DEFAULT '',
  port INTEGER,
  database_name VARCHAR(255) DEFAULT '',
  username VARCHAR(128) DEFAULT '',
  password TEXT DEFAULT '',
  file_path TEXT DEFAULT '',
  description TEXT DEFAULT '',
  status VARCHAR(32) NOT NULL DEFAULT 'ready',
  last_synced_at TIMESTAMPTZ,
  created_by TEXT REFERENCES public.ng_users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS ix_ng_datasources_project ON public.ng_datasources(project_id);

CREATE TABLE IF NOT EXISTS public.ng_table_schemas (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES public.ng_projects(id) ON DELETE CASCADE,
  datasource_id TEXT NOT NULL REFERENCES public.ng_datasources(id) ON DELETE CASCADE,
  schema_name VARCHAR(128) NOT NULL DEFAULT 'public',
  table_name VARCHAR(255) NOT NULL,
  display_name VARCHAR(255) DEFAULT '',
  description TEXT DEFAULT '',
  primary_time_column VARCHAR(128) DEFAULT '',
  row_count BIGINT DEFAULT 0,
  columns_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  rls_column VARCHAR(128) DEFAULT '',
  rls_claim VARCHAR(64) DEFAULT 'dept',
  rls_bypass_admin BOOLEAN NOT NULL DEFAULT TRUE,
  is_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (datasource_id, schema_name, table_name)
);
ALTER TABLE public.ng_table_schemas ADD COLUMN IF NOT EXISTS rls_column VARCHAR(128) DEFAULT '';
ALTER TABLE public.ng_table_schemas ADD COLUMN IF NOT EXISTS rls_claim VARCHAR(64) DEFAULT 'dept';
ALTER TABLE public.ng_table_schemas ADD COLUMN IF NOT EXISTS rls_bypass_admin BOOLEAN NOT NULL DEFAULT TRUE;
CREATE INDEX IF NOT EXISTS ix_ng_tables_ds ON public.ng_table_schemas(datasource_id);

CREATE TABLE IF NOT EXISTS public.ng_table_relations (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES public.ng_projects(id) ON DELETE CASCADE,
  datasource_id TEXT NOT NULL REFERENCES public.ng_datasources(id) ON DELETE CASCADE,
  from_table VARCHAR(255) NOT NULL,
  from_column VARCHAR(255) NOT NULL,
  to_table VARCHAR(255) NOT NULL,
  to_column VARCHAR(255) NOT NULL,
  join_type VARCHAR(16) NOT NULL DEFAULT 'N:1',
  description TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.ng_metrics (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES public.ng_projects(id) ON DELETE CASCADE,
  datasource_id TEXT REFERENCES public.ng_datasources(id) ON DELETE SET NULL,
  name VARCHAR(160) NOT NULL,
  aliases_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  category VARCHAR(80) DEFAULT '通用指标',
  sql_formula TEXT NOT NULL,
  description TEXT DEFAULT '',
  related_tables_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_verified BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by TEXT REFERENCES public.ng_users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS ix_ng_metrics_project ON public.ng_metrics(project_id);

CREATE TABLE IF NOT EXISTS public.ng_glossary (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES public.ng_projects(id) ON DELETE CASCADE,
  term VARCHAR(160) NOT NULL,
  synonyms_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  definition TEXT NOT NULL DEFAULT '',
  filter_sql TEXT DEFAULT '',
  scope VARCHAR(32) NOT NULL DEFAULT 'project',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by TEXT REFERENCES public.ng_users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS ix_ng_glossary_project ON public.ng_glossary(project_id);

CREATE TABLE IF NOT EXISTS public.ng_sql_examples (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES public.ng_projects(id) ON DELETE CASCADE,
  datasource_id TEXT REFERENCES public.ng_datasources(id) ON DELETE SET NULL,
  question TEXT NOT NULL,
  sql_query TEXT NOT NULL,
  explanation TEXT DEFAULT '',
  tags_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  source VARCHAR(32) NOT NULL DEFAULT 'manual',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by TEXT REFERENCES public.ng_users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS ix_ng_examples_project ON public.ng_sql_examples(project_id);

CREATE TABLE IF NOT EXISTS public.ng_memories (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES public.ng_projects(id) ON DELETE CASCADE,
  phrase VARCHAR(200) NOT NULL,
  canonical_value VARCHAR(255) NOT NULL,
  target_table VARCHAR(255) DEFAULT '',
  target_column VARCHAR(255) DEFAULT '',
  notes TEXT DEFAULT '',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by TEXT REFERENCES public.ng_users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS ix_ng_memories_project ON public.ng_memories(project_id);

CREATE TABLE IF NOT EXISTS public.ng_benchmarks (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES public.ng_projects(id) ON DELETE CASCADE,
  datasource_id TEXT REFERENCES public.ng_datasources(id) ON DELETE SET NULL,
  question TEXT NOT NULL,
  expected_sql TEXT DEFAULT '',
  expected_answer TEXT DEFAULT '',
  tags_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  last_status VARCHAR(32) NOT NULL DEFAULT 'pending',
  last_sql TEXT DEFAULT '',
  last_answer TEXT DEFAULT '',
  last_score DOUBLE PRECISION,
  last_run_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS ix_ng_benchmarks_project ON public.ng_benchmarks(project_id);

CREATE TABLE IF NOT EXISTS public.ng_agent_settings (
  project_id TEXT PRIMARY KEY REFERENCES public.ng_projects(id) ON DELETE CASCADE,
  system_rules TEXT DEFAULT '',
  output_format TEXT DEFAULT '',
  preset_questions_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  default_llm_model_id TEXT REFERENCES public.ng_models(id) ON DELETE SET NULL,
  default_embedding_model_id TEXT REFERENCES public.ng_models(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.ng_knowledge_bases (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES public.ng_projects(id) ON DELETE CASCADE,
  name VARCHAR(160) NOT NULL,
  description TEXT DEFAULT '',
  parse_strategy VARCHAR(64) NOT NULL DEFAULT 'pageindex_hybrid',
  embedding_model_id TEXT REFERENCES public.ng_models(id) ON DELETE SET NULL,
  created_by TEXT REFERENCES public.ng_users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS ix_ng_kb_project ON public.ng_knowledge_bases(project_id);

CREATE TABLE IF NOT EXISTS public.ng_documents (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES public.ng_projects(id) ON DELETE CASCADE,
  kb_id TEXT NOT NULL REFERENCES public.ng_knowledge_bases(id) ON DELETE CASCADE,
  filename VARCHAR(255) NOT NULL,
  mime_type VARCHAR(128) DEFAULT 'text/plain',
  file_size BIGINT NOT NULL DEFAULT 0,
  page_count INTEGER NOT NULL DEFAULT 1,
  pages_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  tree_index_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  status VARCHAR(32) NOT NULL DEFAULT 'ready',
  created_by TEXT REFERENCES public.ng_users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS ix_ng_docs_kb ON public.ng_documents(kb_id);

CREATE TABLE IF NOT EXISTS public.ng_doc_chunks (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES public.ng_projects(id) ON DELETE CASCADE,
  kb_id TEXT NOT NULL REFERENCES public.ng_knowledge_bases(id) ON DELETE CASCADE,
  document_id TEXT NOT NULL REFERENCES public.ng_documents(id) ON DELETE CASCADE,
  page_no INTEGER NOT NULL DEFAULT 1,
  chunk_index INTEGER NOT NULL DEFAULT 0,
  heading TEXT DEFAULT '',
  content TEXT NOT NULL,
  keywords TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS ix_ng_chunks_kb ON public.ng_doc_chunks(kb_id);
CREATE INDEX IF NOT EXISTS ix_ng_chunks_doc ON public.ng_doc_chunks(document_id);

CREATE TABLE IF NOT EXISTS public.ng_sessions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES public.ng_projects(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES public.ng_users(id) ON DELETE CASCADE,
  mode VARCHAR(32) NOT NULL DEFAULT 'ask_data',
  title VARCHAR(255) NOT NULL DEFAULT '新对话',
  target_id TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS ix_ng_sessions_proj_user ON public.ng_sessions(project_id, user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS public.ng_messages (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES public.ng_sessions(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES public.ng_projects(id) ON DELETE CASCADE,
  role VARCHAR(24) NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  sql_query TEXT DEFAULT '',
  result_json JSONB,
  chart_json JSONB,
  citations_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  trace_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  feedback VARCHAR(16),
  feedback_note TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS ix_ng_messages_session ON public.ng_messages(session_id, created_at ASC);

CREATE TABLE IF NOT EXISTS public.ng_publish_groups (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES public.ng_projects(id) ON DELETE CASCADE,
  name VARCHAR(160) NOT NULL,
  description TEXT DEFAULT '',
  api_key VARCHAR(128) NOT NULL UNIQUE,
  allowed_modes_json JSONB NOT NULL DEFAULT '["ask_data","ask_doc"]'::jsonb,
  bound_datasource_ids_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  bound_kb_ids_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  call_count BIGINT NOT NULL DEFAULT 0,
  last_called_at TIMESTAMPTZ,
  created_by TEXT REFERENCES public.ng_users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS ix_ng_publish_project ON public.ng_publish_groups(project_id);

CREATE TABLE IF NOT EXISTS public.ng_llm_usage (
  id TEXT PRIMARY KEY,
  project_id TEXT REFERENCES public.ng_projects(id) ON DELETE SET NULL,
  user_id TEXT REFERENCES public.ng_users(id) ON DELETE SET NULL,
  session_id TEXT REFERENCES public.ng_sessions(id) ON DELETE SET NULL,
  model_name VARCHAR(160) NOT NULL,
  operation VARCHAR(64) NOT NULL DEFAULT 'chat',
  prompt_tokens INTEGER NOT NULL DEFAULT 0,
  completion_tokens INTEGER NOT NULL DEFAULT 0,
  total_tokens INTEGER NOT NULL DEFAULT 0,
  latency_ms INTEGER NOT NULL DEFAULT 0,
  cost_usd DOUBLE PRECISION NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS ix_ng_llm_usage_created ON public.ng_llm_usage(created_at DESC);
`;

const MIGRATION_DDL = `
ALTER TABLE public.ng_knowledge_bases
  ADD COLUMN IF NOT EXISTS chunk_config_json JSONB NOT NULL DEFAULT '{"strategy":"semantic","chunk_size":600,"chunk_overlap":80,"preserve_tables":true,"render_pages":true,"ocr_mode":"auto","external_parser_url":""}'::jsonb;

ALTER TABLE public.ng_documents
  ADD COLUMN IF NOT EXISTS file_path TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS file_hash VARCHAR(64) DEFAULT '',
  ADD COLUMN IF NOT EXISTS parse_stage VARCHAR(32) NOT NULL DEFAULT 'ready',
  ADD COLUMN IF NOT EXISTS parse_progress INTEGER NOT NULL DEFAULT 100,
  ADD COLUMN IF NOT EXISTS parse_error TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS parse_meta_json JSONB NOT NULL DEFAULT '{}'::jsonb;
CREATE INDEX IF NOT EXISTS ix_ng_docs_kb_hash ON public.ng_documents(kb_id, file_hash);

ALTER TABLE public.ng_doc_chunks
  ADD COLUMN IF NOT EXISTS section_path TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS chunk_type VARCHAR(24) NOT NULL DEFAULT 'text',
  ADD COLUMN IF NOT EXISTS token_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS embedding_json JSONB,
  ADD COLUMN IF NOT EXISTS embedding_model VARCHAR(128) DEFAULT '';
`;

export async function ensureCoreSchema(pool) {
  await pool.query(SCHEMA_DDL);
  await pool.query(MIGRATION_DDL);
  return { version: SCHEMA_VERSION, tables: CORE_TABLES.length };
}
