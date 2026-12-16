import { randomUUID } from 'node:crypto';
import { Service } from '@deepseek-ai/cordis';
import { defineTool } from '@deepseek-ai/dsh-tools';
import { runReadOnlyQuery } from './datasource.js';
import { scoreTextRelevance, embedTexts, hybridRankChunks } from './pageindex.js';
import { decryptSecret, loadDatasourceMaskRules, applyColumnMasking } from '../core/crypto.js';
import { applyRowLevelSecurity } from './rls.js';

export function inferChartSpec(columns, rows) {
  if (!columns.length || !rows.length || rows.length > 50) return null;
  const numericCols = columns.filter((col) =>
    rows.some((r) => typeof r[col] === 'number' || (typeof r[col] === 'string' && /^-?\d+(\.\d+)?$/.test(r[col].trim()))),
  );
  const labelCols = columns.filter((col) => !numericCols.includes(col));
  if (!numericCols.length || !labelCols.length) return null;
  const xCol = labelCols[0];
  const yCol = numericCols[0];
  const isTime = /date|month|year|day|time|月|年|日|季/i.test(xCol);
  return {
    type: isTime ? 'line' : 'bar',
    title: `${yCol}（按 ${xCol}）`,
    xField: xCol,
    yFields: numericCols.slice(0, 3),
    data: rows.map((r) => {
      const obj = { [xCol]: String(r[xCol] ?? '') };
      for (const yc of numericCols.slice(0, 3)) obj[yc] = Number(r[yc] ?? 0);
      return obj;
    }),
  };
}

async function callOpenAiCompatibleChat({ model, messages, tools }) {
  const apiBase = String(model.api_base || '').replace(/\/+$/, '');
  const endpoint = apiBase.endsWith('/chat/completions') ? apiBase : `${apiBase}/chat/completions`;
  const headers = { 'content-type': 'application/json' };
  const apiKey = decryptSecret(model.api_key || '');
  if (apiKey) headers.authorization = `Bearer ${apiKey}`;
  const body = {
    model: model.model_name,
    messages,
    temperature: 0.1,
    ...(tools?.length ? { tools, tool_choice: 'auto' } : {}),
  };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 35_000);
  try {
    const res = await fetch(endpoint, { method: 'POST', headers, body: JSON.stringify(body), signal: controller.signal });
    if (!res.ok) throw new Error(`LLM HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

/** True token-by-token upstream OpenAI-compatible SSE stream helper */
async function callOpenAiCompatibleStream({ model, messages, onDelta }) {
  if (typeof onDelta !== 'function') {
    const resp = await callOpenAiCompatibleChat({ model, messages });
    return {
      text: resp?.choices?.[0]?.message?.content?.trim() || '',
      usage: resp?.usage || null,
      streamed: false,
    };
  }
  const apiBase = String(model.api_base || '').replace(/\/+$/, '');
  const endpoint = apiBase.endsWith('/chat/completions') ? apiBase : `${apiBase}/chat/completions`;
  const headers = { 'content-type': 'application/json' };
  const apiKey = decryptSecret(model.api_key || '');
  if (apiKey) headers.authorization = `Bearer ${apiKey}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 45_000);
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({ model: model.model_name, messages, temperature: 0.1, stream: true }),
      signal: controller.signal,
    });
    if (!res.ok || !res.body) throw new Error(`LLM Stream HTTP ${res.status}`);
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    let full = '';
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split('\n');
      buf = lines.pop() || '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const payload = trimmed.slice(5).trim();
        if (!payload || payload === '[DONE]') continue;
        try {
          const parsed = JSON.parse(payload);
          const token = parsed?.choices?.[0]?.delta?.content;
          if (token) {
            full += token;
            onDelta(token);
          }
        } catch {}
      }
    }
    return { text: full.trim(), usage: null, streamed: full.length > 0 };
  } finally {
    clearTimeout(timer);
  }
}

export class NeiGongAgentRuntime extends Service {
  constructor(ctx, { pool }) {
    super(ctx, 'neigongAgent');
    this.pool = pool;
    this.registerDshTools();
  }

  /** Register native DSH tool definitions on @deepseek-ai/dsh-tools */
  registerDshTools() {
    const toolsSvc = this.ctx.get('tools');
    if (!toolsSvc || typeof toolsSvc.register !== 'function') return;

    const jsonOutput = {
      schema: { type: 'json' },
      render: (_args, value) => JSON.stringify(value ?? {}),
    };

    const specs = [
      defineTool({
        name: 'ng_search_schema',
        description: 'Inspect MDL table schemas, columns, Chinese display names, and table JOIN relations for a datasource.',
        parameters: {
          project_id: { type: 'string', required: true },
          datasource_id: { type: 'string' },
          query: { type: 'string' },
        },
        output: jsonOutput,
        execute: async (args) => this.toolSearchSchema(args),
      }),
      defineTool({
        name: 'ng_search_semantic_assets',
        description: 'Retrieve MDL metrics, business glossary terms, Vanna few-shot SQL examples, and disambiguation memories.',
        parameters: {
          project_id: { type: 'string', required: true },
          query: { type: 'string', required: true },
        },
        output: jsonOutput,
        execute: async (args) => this.toolSearchSemanticAssets(args),
      }),
      defineTool({
        name: 'ng_run_readonly_sql',
        description: 'Execute a strictly read-only SQL query against a bound project datasource.',
        parameters: {
          project_id: { type: 'string', required: true },
          datasource_id: { type: 'string', required: true },
          sql: { type: 'string', required: true },
        },
        output: jsonOutput,
        execute: async (args) => this.toolRunReadOnlySql(args),
      }),
      defineTool({
        name: 'ng_pageindex_tree',
        description: 'PageIndex tree-index reasoning: inspect hierarchical document outlines and page ranges in a knowledge base.',
        parameters: {
          project_id: { type: 'string', required: true },
          kb_id: { type: 'string' },
          query: { type: 'string', required: true },
        },
        output: jsonOutput,
        execute: async (args) => this.toolPageIndexTree(args),
      }),
      defineTool({
        name: 'ng_read_doc_pages',
        description: 'Read exact original pages from a parsed document for grounded citation.',
        parameters: {
          project_id: { type: 'string', required: true },
          document_id: { type: 'string', required: true },
          pages: { type: 'array', items: { type: 'integer' } },
        },
        output: jsonOutput,
        execute: async (args) => this.toolReadDocPages(args),
      }),
      defineTool({
        name: 'ng_search_doc_chunks',
        description: 'Hybrid keyword & heading retrieval across knowledge base document chunks.',
        parameters: {
          project_id: { type: 'string', required: true },
          kb_id: { type: 'string' },
          query: { type: 'string', required: true },
        },
        output: jsonOutput,
        execute: async (args) => this.toolSearchDocChunks(args),
      }),
    ];

    for (const tool of specs) {
      try {
        this.ctx.effect(() => toolsSvc.register(tool), `neigong.dshTool.${tool.name}`);
      } catch {
        // Ignore if already registered
      }
    }
  }

  async resolveActiveLlm(projectId) {
    const { rows: settings } = await this.pool.query(
      `SELECT default_llm_model_id FROM public.ng_agent_settings WHERE project_id = $1`,
      [projectId],
    );
    const preferredId = settings[0]?.default_llm_model_id;
    if (preferredId) {
      const { rows } = await this.pool.query(
        `SELECT * FROM public.ng_models WHERE id = $1 AND is_enabled = TRUE LIMIT 1`,
        [preferredId],
      );
      if (rows[0]) return { ...rows[0], api_key: decryptSecret(rows[0].api_key || '') };
    }
    const { rows } = await this.pool.query(
      `SELECT * FROM public.ng_models
       WHERE category = 'llm' AND is_enabled = TRUE AND (project_id = $1 OR project_id IS NULL)
       ORDER BY (project_id IS NOT NULL) DESC, is_default DESC, created_at ASC LIMIT 1`,
      [projectId],
    );
    return rows[0] ? { ...rows[0], api_key: decryptSecret(rows[0].api_key || '') } : null;
  }

  async recordUsage({ projectId, userId, sessionId, modelName, operation, promptTokens, completionTokens, latencyMs }) {
    const total = (promptTokens || 0) + (completionTokens || 0);
    const costUsd = Number(((promptTokens || 0) * 0.0000005 + (completionTokens || 0) * 0.0000015).toFixed(6));
    await this.pool.query(
      `INSERT INTO public.ng_llm_usage
       (id, project_id, user_id, session_id, model_name, operation, prompt_tokens, completion_tokens, total_tokens, latency_ms, cost_usd)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [randomUUID(), projectId || null, userId || null, sessionId || null, modelName || 'dsh-local-planner', operation, promptTokens || 0, completionTokens || 0, total, latencyMs || 0, costUsd],
    );
  }

  async toolSearchSchema({ project_id, datasource_id, query = '' }) {
    const params = [project_id];
    let dsFilter = '';
    if (datasource_id) {
      params.push(datasource_id);
      dsFilter = ` AND datasource_id = $${params.length}`;
    }
    const { rows: tables } = await this.pool.query(
      `SELECT datasource_id, schema_name, table_name, display_name, description, primary_time_column, row_count, columns_json
       FROM public.ng_table_schemas WHERE project_id = $1 AND is_enabled = TRUE ${dsFilter} ORDER BY table_name LIMIT 60`,
      params,
    );
    const { rows: relations } = await this.pool.query(
      `SELECT datasource_id, from_table, from_column, to_table, to_column, join_type, description
       FROM public.ng_table_relations WHERE project_id = $1 ${dsFilter}`,
      params,
    );
    const ranked = tables
      .map((t) => ({
        ...t,
        _score: query ? scoreTextRelevance(query, `${t.table_name} ${t.display_name} ${t.description} ${JSON.stringify(t.columns_json)}`) : 1,
      }))
      .sort((a, b) => b._score - a._score)
      .slice(0, 12);
    return { tables: ranked, relations };
  }

  async toolSearchSemanticAssets({ project_id, query = '' }) {
    const [metrics, glossary, examples, memories, settings] = await Promise.all([
      this.pool.query(`SELECT id, datasource_id, name, aliases_json, category, sql_formula, description, related_tables_json, is_verified FROM public.ng_metrics WHERE project_id=$1 AND is_active=TRUE`, [project_id]),
      this.pool.query(`SELECT id, term, synonyms_json, definition, filter_sql, scope FROM public.ng_glossary WHERE project_id=$1 AND is_active=TRUE`, [project_id]),
      this.pool.query(`SELECT id, datasource_id, question, sql_query, explanation, tags_json FROM public.ng_sql_examples WHERE project_id=$1 AND is_active=TRUE`, [project_id]),
      this.pool.query(`SELECT id, phrase, canonical_value, target_table, target_column, notes FROM public.ng_memories WHERE project_id=$1 AND is_active=TRUE`, [project_id]),
      this.pool.query(`SELECT system_rules, output_format FROM public.ng_agent_settings WHERE project_id=$1`, [project_id]),
    ]);
    const rank = (arr, fn) => arr
      .map((item) => ({ ...item, _score: scoreTextRelevance(query, fn(item)) }))
      .sort((a, b) => b._score - a._score);
    return {
      metrics: rank(metrics.rows, (m) => `${m.name} ${(m.aliases_json || []).join(' ')} ${m.category} ${m.description}`).slice(0, 6),
      glossary: rank(glossary.rows, (g) => `${g.term} ${(g.synonyms_json || []).join(' ')} ${g.definition}`).slice(0, 6),
      examples: rank(examples.rows, (e) => `${e.question} ${e.explanation} ${(e.tags_json || []).join(' ')}`).slice(0, 5),
      memories: rank(memories.rows, (m) => `${m.phrase} ${m.canonical_value} ${m.notes}`).slice(0, 5),
      agent_settings: settings.rows[0] || { system_rules: '', output_format: '' },
    };
  }

  async toolRunReadOnlySql({ project_id, datasource_id, sql, rlsContext = null }) {
    const { rows } = await this.pool.query(
      `SELECT * FROM public.ng_datasources WHERE id = $1 AND project_id = $2 LIMIT 1`,
      [datasource_id, project_id],
    );
    if (!rows.length) throw Object.assign(new Error('目标数据源不存在'), { status: 404 });
    const ds = rows[0];
    let effectiveSql = sql;
    let rlsApplied = [];
    if (rlsContext) {
      const { rows: tblRows } = await this.pool.query(
        `SELECT schema_name, table_name, display_name, rls_column, rls_claim, rls_bypass_admin, is_enabled
         FROM public.ng_table_schemas
         WHERE project_id = $1 AND datasource_id = $2 AND is_enabled = TRUE AND COALESCE(rls_column, '') <> ''`,
        [project_id, datasource_id],
      );
      if (tblRows.length) {
        const rlsRes = applyRowLevelSecurity({ sql, dbType: ds.db_type, tables: tblRows, rlsContext });
        effectiveSql = rlsRes.sql;
        rlsApplied = rlsRes.rls_applied;
      }
    }
    const rawResult = await runReadOnlyQuery(ds, effectiveSql, { maxRows: 200 });
    const maskMap = await loadDatasourceMaskRules(this.pool, project_id, datasource_id);
    const masked = applyColumnMasking(rawResult.rows, maskMap);
    return { ...rawResult, rows: masked.rows, masked_columns: masked.masked_columns, rls_applied: rlsApplied };
  }

  async toolPageIndexTree({ project_id, kb_id, query }) {
    const params = [project_id];
    let filter = '';
    if (kb_id) {
      params.push(kb_id);
      filter = ` AND kb_id = $${params.length}`;
    }
    const { rows: docs } = await this.pool.query(
      `SELECT id, kb_id, filename, page_count, tree_index_json FROM public.ng_documents WHERE project_id = $1 ${filter} ORDER BY created_at DESC LIMIT 30`,
      params,
    );
    const hits = [];
    const walk = (doc, nodes) => {
      for (const n of nodes || []) {
        const sc = scoreTextRelevance(query, `${doc.filename} ${n.title} ${n.summary}`);
        hits.push({
          document_id: doc.id,
          kb_id: doc.kb_id,
          filename: doc.filename,
          node_id: n.node_id,
          title: n.title,
          start_page: n.start_page,
          end_page: n.end_page,
          summary: n.summary,
          score: sc,
        });
        if (Array.isArray(n.children) && n.children.length) walk(doc, n.children);
      }
    };
    for (const d of docs) walk(d, d.tree_index_json);
    hits.sort((a, b) => b.score - a.score);
    return { documents_scanned: docs.length, matched_nodes: hits.slice(0, 8) };
  }

  async toolReadDocPages({ project_id, document_id, pages = [1] }) {
    const { rows } = await this.pool.query(
      `SELECT id, filename, pages_json FROM public.ng_documents WHERE id = $1 AND project_id = $2 LIMIT 1`,
      [document_id, project_id],
    );
    if (!rows.length) return { error: '文档不存在', pages: [] };
    const wanted = new Set(pages.map(Number));
    const matched = (rows[0].pages_json || []).filter((p) => wanted.has(Number(p.page)));
    return { document_id: rows[0].id, filename: rows[0].filename, pages: matched };
  }

  async resolveEmbeddingModel(projectId, kbId) {
    if (kbId) {
      const kbRes = await this.pool.query(
        `SELECT m.* FROM public.ng_knowledge_bases k JOIN public.ng_models m ON m.id = k.embedding_model_id WHERE k.id=$1 AND m.is_enabled=TRUE LIMIT 1`,
        [kbId],
      );
      if (kbRes.rows.length) return { ...kbRes.rows[0], api_key: decryptSecret(kbRes.rows[0].api_key || '') };
    }
    const { rows } = await this.pool.query(
      `SELECT * FROM public.ng_models
       WHERE category='embedding' AND is_enabled=TRUE AND (project_id=$1 OR project_id IS NULL)
       ORDER BY (project_id IS NOT NULL) DESC, is_default DESC, created_at ASC LIMIT 1`,
      [projectId],
    );
    return rows[0] ? { ...rows[0], api_key: decryptSecret(rows[0].api_key || '') } : null;
  }

  async toolSearchDocChunks({ project_id, kb_id, query, tree_hits = null, mode = 'pageindex_hybrid', top_k = 6 }) {
    const params = [project_id];
    let filter = '';
    if (kb_id) {
      params.push(kb_id);
      filter = ` AND c.kb_id = $${params.length}`;
    }
    const { rows } = await this.pool.query(
      `SELECT c.id, c.document_id, d.filename, d.parse_meta_json, c.kb_id, c.page_no, c.chunk_index,
              c.heading, c.section_path, c.chunk_type, c.token_count, c.content, c.keywords, c.embedding_json
       FROM public.ng_doc_chunks c
       JOIN public.ng_documents d ON d.id = c.document_id
       WHERE c.project_id = $1 AND d.status = 'ready' ${filter}
       LIMIT 1500`,
      params,
    );

    // Optional real Embedding query vector if chunks have stored vectors
    let queryEmbedding = null;
    const hasVectors = rows.some((r) => Array.isArray(r.embedding_json) && r.embedding_json.length > 0);
    if (hasVectors) {
      const embModel = await this.resolveEmbeddingModel(project_id, kb_id);
      if (embModel) {
        const embRes = await embedTexts([query], embModel);
        if (embRes.status === 'ok' && embRes.vectors[0]) queryEmbedding = embRes.vectors[0];
      }
    }

    const enrichedRows = rows.map((r) => {
      const rendered = Array.isArray(r.parse_meta_json?.rendered_pages) ? r.parse_meta_json.rendered_pages : [];
      return {
        ...r,
        has_page_image: rendered.includes(Number(r.page_no)),
      };
    });

    const ranked = hybridRankChunks({
      chunks: enrichedRows,
      treeHits: Array.isArray(tree_hits) ? tree_hits : [],
      query,
      queryEmbedding,
      mode,
      topK: top_k,
    });
    return {
      total_candidates: ranked.total_candidates,
      used_vector: ranked.used_vector,
      hits: ranked.hits.map(({ embedding_json: _ej, parse_meta_json: _pm, ...rest }) => rest),
    };
  }

  async loadSessionHistory(sessionId, limit = 6) {
    if (!sessionId) return [];
    const { rows } = await this.pool.query(
      `SELECT role, content, sql_query FROM public.ng_messages WHERE session_id=$1 ORDER BY created_at DESC LIMIT $2`,
      [sessionId, limit],
    );
    return rows.reverse();
  }

  buildDataFollowups(question, schemaCtx, dsName) {
    const out = [];
    if (!/趋势|月|按月/.test(question)) out.push('按月份拆解趋势变化');
    if (!/前|top|排名/i.test(question)) out.push('只看排名前 3 的明细');
    const firstTbl = schemaCtx.tables?.[0];
    if (firstTbl?.display_name && !question.includes(firstTbl.display_name)) {
      out.push(`查看${firstTbl.display_name}最近 10 条明细`);
    } else {
      out.push(`按大区或产品线交叉汇总分析（${dsName}）`);
    }
    return out.slice(0, 3);
  }

  buildDocFollowups(citations) {
    const out = [];
    if (citations[0]?.filename) {
      out.push(`总结《${citations[0].filename}》的关键制度条款`);
    }
    out.push('上述规定有哪些例外或审批前提条件？');
    out.push('把关键数字与标准整理成对照清单');
    return out.slice(0, 3);
  }

  /** Execute Ask-Data via DSH Agentic NL2SQL (MDL + Vanna + Multi-Turn + SQL Self-Repair) */
  async askData({ projectId, userId, sessionId, question, datasourceId, rlsContext = null, onStep }) {
    const started = Date.now();
    const trace = [];
    const emitStep = (stepObj) => {
      trace.push(stepObj);
      if (typeof onStep === 'function') {
        try { onStep(stepObj); } catch {}
      }
    };

    const history = await this.loadSessionHistory(sessionId, 6);
    const prevAssistantWithSql = [...history].reverse().find((m) => m.role === 'assistant' && m.sql_query);

    // 1. Resolve target datasource
    let ds;
    if (datasourceId) {
      const { rows } = await this.pool.query(`SELECT * FROM public.ng_datasources WHERE id=$1 AND project_id=$2`, [datasourceId, projectId]);
      ds = rows[0];
    }
    if (!ds) {
      const { rows } = await this.pool.query(`SELECT * FROM public.ng_datasources WHERE project_id=$1 ORDER BY created_at ASC LIMIT 1`, [projectId]);
      ds = rows[0];
    }
    if (!ds) {
      const step = { step: 1, tool: 'ng_search_schema', summary: '未检测到可用数据源' };
      emitStep(step);
      return {
        content: '当前项目尚未配置数据源。请先在左侧进入「数据源」添加 PostgreSQL / MySQL / SQLite / DuckDB 或上传 CSV/Excel 文件。',
        sql_query: '',
        result: null,
        chart: null,
        citations: [],
        followups: [],
        trace,
      };
    }

    // 2. DSH Tool Step 1 & 2: Schema + MDL/Vanna Semantic Retrieval
    const tSchema = Date.now();
    const schemaCtx = await this.toolSearchSchema({ project_id: projectId, datasource_id: ds.id, query: question });
    emitStep({
      step: 1,
      tool: 'ng_search_schema',
      duration_ms: Date.now() - tSchema,
      summary: `扫描数据源「${ds.name}」，召回 ${schemaCtx.tables.length} 张可见表、${schemaCtx.relations.length} 条 MDL 关联`,
    });

    const tSem = Date.now();
    const semanticCtx = await this.toolSearchSemanticAssets({ project_id: projectId, query: question });
    emitStep({
      step: 2,
      tool: 'ng_search_semantic_assets',
      duration_ms: Date.now() - tSem,
      summary: `召回 MDL 指标 ${semanticCtx.metrics.filter((m) => m._score > 0).length} 项、词典 ${semanticCtx.glossary.filter((g) => g._score > 0).length} 项、Vanna 样例 ${semanticCtx.examples.filter((e) => e._score > 0).length} 条、消歧记忆 ${semanticCtx.memories.filter((m) => m._score > 0).length} 条`,
    });

    // Apply disambiguation memories
    let normalizedQuestion = question;
    for (const mem of semanticCtx.memories) {
      if (mem.phrase && normalizedQuestion.includes(mem.phrase)) {
        normalizedQuestion = normalizedQuestion.replaceAll(mem.phrase, `${mem.phrase}(${mem.canonical_value})`);
      }
    }

    // 3. Try real LLM if configured with a reachable API key / local Ollama
    const model = await this.resolveActiveLlm(projectId);
    let chosenSql = '';
    let llmAnswer = '';
    let usedModelName = 'dsh-mdl-vanna-local';
    let promptTokens = 0;
    let completionTokens = 0;
    let sysPrompt = '';

    const canCallRemoteLlm = Boolean(
      model && (model.api_key || String(model.api_base || '').includes('127.0.0.1') || String(model.api_base || '').includes('localhost')),
    );

    if (canCallRemoteLlm) {
      try {
        const tLlm = Date.now();
        const schemaText = schemaCtx.tables.map((t) => {
          const cols = (t.columns_json || []).filter((c) => c.is_visible !== false).map((c) => `${c.name}(${c.data_type}${c.display_name ? ',' + c.display_name : ''})`).join(', ');
          return `- ${t.schema_name}.${t.table_name} (${t.display_name || ''}): ${cols}`;
        }).join('\n');
        const relsText = schemaCtx.relations.map((r) => `- ${r.from_table}.${r.from_column} (${r.join_type}) ${r.to_table}.${r.to_column}`).join('\n');
        const metricsText = semanticCtx.metrics.map((m) => `- 指标「${m.name}」: ${m.sql_formula} (${m.description})`).join('\n');
        const examplesText = semanticCtx.examples.map((e) => `Q: ${e.question}\nSQL: ${e.sql_query}`).join('\n\n');
        const glossaryText = semanticCtx.glossary.map((g) => `- ${g.term}: ${g.definition} ${g.filter_sql ? `[SQL: ${g.filter_sql}]` : ''}`).join('\n');
        sysPrompt = [
          `你是 NeiGong-Data 的 DSH NL2SQL 分析专家。数据库类型：${ds.db_type}。`,
          '必须只输出一条合法只读 SELECT SQL，并用 ```sql ... ``` 包裹。支持多轮追问上下文。',
          semanticCtx.agent_settings?.system_rules ? `项目规则：${semanticCtx.agent_settings.system_rules}` : '',
          `表结构：\n${schemaText}`,
          relsText ? `MDL 表间关联：\n${relsText}` : '',
          metricsText ? `MDL 业务指标：\n${metricsText}` : '',
          glossaryText ? `业务词典：\n${glossaryText}` : '',
          examplesText ? `参考 SQL 样例（Vanna Few-Shot）：\n${examplesText}` : '',
        ].filter(Boolean).join('\n\n');

        const historyMsgs = history.slice(-4).map((h) => ({
          role: h.role === 'assistant' ? 'assistant' : 'user',
          content: h.role === 'assistant' && h.sql_query ? `${h.content}\n\`\`\`sql\n${h.sql_query}\n\`\`\`` : h.content,
        }));

        const resp = await callOpenAiCompatibleChat({
          model,
          messages: [
            { role: 'system', content: sysPrompt },
            ...historyMsgs,
            { role: 'user', content: normalizedQuestion },
          ],
        });
        const text = resp?.choices?.[0]?.message?.content || '';
        const sqlMatch = text.match(/```sql\s*([\s\S]*?)```/i) || text.match(/(SELECT[\s\S]+)/i);
        if (sqlMatch) {
          chosenSql = sqlMatch[1].trim().replace(/;+\s*$/, '');
          usedModelName = model.model_name;
          promptTokens = resp?.usage?.prompt_tokens || Math.ceil(sysPrompt.length / 3);
          completionTokens = resp?.usage?.completion_tokens || Math.ceil(text.length / 3);
          emitStep({ step: trace.length + 1, tool: 'dsh_llm_generate_sql', duration_ms: Date.now() - tLlm, summary: `调用模型 ${model.model_name} 生成只读 SQL` });
        }
      } catch (err) {
        emitStep({ step: trace.length + 1, tool: 'dsh_llm_fallback', summary: `远端模型不可达（${err.message}），切换至 DSH 语义确定性规划器` });
      }
    }

    // 4. Deterministic DSH Semantic Planner (with Multi-Turn Follow-up Refinement!)
    let matchedSourceNote = '';
    if (!chosenSql) {
      const topNMatch = question.match(/(?:前|top)\s*(\d+)/i);
      const isFollowupLimit = prevAssistantWithSql && topNMatch && question.length <= 24;
      const topExample = semanticCtx.examples[0];
      const topMetric = semanticCtx.metrics[0];

      if (isFollowupLimit) {
        const n = Math.min(50, Math.max(1, Number(topNMatch[1])));
        const baseSql = prevAssistantWithSql.sql_query.replace(/;+\s*$/, '');
        chosenSql = `SELECT * FROM (${baseSql}) AS _prev_result LIMIT ${n}`;
        matchedSourceNote = `承接上一轮查询上下文，截取排名前 ${n} 条结果`;
      } else if (topExample && topExample._score >= 4) {
        chosenSql = topExample.sql_query;
        matchedSourceNote = `命中 Vanna 样例「${topExample.question}」`;
      } else if (topMetric && topMetric._score >= 3 && /^\s*(SELECT|WITH)\b/i.test(topMetric.sql_formula)) {
        chosenSql = topMetric.sql_formula;
        matchedSourceNote = `命中 MDL 业务指标「${topMetric.name}」`;
      } else if (schemaCtx.tables.length) {
        const tbl = schemaCtx.tables[0];
        const ref = ds.db_type === 'postgresql' ? `"${tbl.schema_name}"."${tbl.table_name}"` : `"${tbl.table_name}"`;
        const cols = (tbl.columns_json || []).filter((c) => c.is_visible !== false);
        const numCol = cols.find((c) => /int|numeric|decimal|real|double|float|money/i.test(c.data_type));
        const dimCol = cols.find((c) => c !== numCol && /char|text|varchar|name|dept|region|category|status/i.test(c.data_type));
        if (/汇总|统计|对比|按|分布|各|top|排名|总计|求和/i.test(question) && numCol && dimCol) {
          chosenSql = ds.db_type === 'postgresql'
            ? `SELECT "${dimCol.name}", ROUND(SUM("${numCol.name}")::numeric, 2) AS total_${numCol.name}, COUNT(*) AS record_count FROM ${ref} GROUP BY "${dimCol.name}" ORDER BY total_${numCol.name} DESC LIMIT 20`
            : `SELECT "${dimCol.name}", ROUND(SUM("${numCol.name}"), 2) AS total_${numCol.name}, COUNT(*) AS record_count FROM ${ref} GROUP BY "${dimCol.name}" ORDER BY total_${numCol.name} DESC LIMIT 20`;
          matchedSourceNote = `基于数据表「${tbl.display_name || tbl.table_name}」自动构造分组聚合查询`;
        } else {
          chosenSql = `SELECT * FROM ${ref} LIMIT 20`;
          matchedSourceNote = `基于数据表「${tbl.display_name || tbl.table_name}」执行明细采样查询`;
        }
      }
      promptTokens = Math.ceil((question.length + 320) / 3);
      completionTokens = Math.ceil((chosenSql.length + 120) / 3);
      emitStep({ step: trace.length + 1, tool: 'dsh_semantic_planner', summary: matchedSourceNote || '生成只读 SQL' });
    }

    // 5. Execute Read-Only SQL via DSH Tool with Self-Correction Retry Loop
    let queryResult = null;
    let chart = null;
    let lastError = null;

    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        queryResult = await this.toolRunReadOnlySql({ project_id: projectId, datasource_id: ds.id, sql: chosenSql, rlsContext });
        chart = inferChartSpec(queryResult.columns, queryResult.rows);
        const rlsNote = queryResult.rls_applied?.length
          ? `，已启用行级安全（${queryResult.rls_applied.map((r) => (r.bypassed ? `${r.table}:管理员豁免` : `${r.table}.${r.column}=${r.value}`)).join(', ')}）`
          : '';
        emitStep({
          step: trace.length + 1,
          tool: 'ng_run_readonly_sql',
          duration_ms: queryResult.elapsed_ms,
          summary: `在「${ds.name}」执行只读 SQL 成功，返回 ${queryResult.total_rows} 行（耗时 ${queryResult.elapsed_ms}ms${rlsNote}）`,
        });
        lastError = null;
        break;
      } catch (err) {
        if (err?.status === 403 || err?.rpcCode === -32003) {
          // Never retry-bypass Fail-Closed RLS security denials
          throw err;
        }
        lastError = err;
        emitStep({
          step: trace.length + 1,
          tool: attempt === 1 ? 'sql_self_repair' : 'ng_run_readonly_sql',
          summary: attempt === 1 ? `SQL 执行报错（${err.message}），启动自动诊断修复重试` : `二次重试仍异常：${err.message}`,
        });
        if (attempt === 2) break;

        let repaired = '';
        if (canCallRemoteLlm && sysPrompt) {
          try {
            const repairResp = await callOpenAiCompatibleChat({
              model,
              messages: [
                { role: 'system', content: sysPrompt },
                { role: 'user', content: `原问题：${normalizedQuestion}\n原 SQL：\n\`\`\`sql\n${chosenSql}\n\`\`\`\n数据库报错：${err.message}\n请修复并只返回一条可执行的只读 SELECT SQL。` },
              ],
            });
            const rText = repairResp?.choices?.[0]?.message?.content || '';
            const rMatch = rText.match(/```sql\s*([\s\S]*?)```/i) || rText.match(/(SELECT[\s\S]+)/i);
            if (rMatch) repaired = rMatch[1].trim().replace(/;+\s*$/, '');
          } catch {}
        }
        if (!repaired && schemaCtx.tables.length) {
          const tbl = schemaCtx.tables[0];
          const ref = ds.db_type === 'postgresql' ? `"${tbl.schema_name}"."${tbl.table_name}"` : `"${tbl.table_name}"`;
          repaired = `SELECT * FROM ${ref} LIMIT 20`;
        }
        if (!repaired || repaired === chosenSql) break;
        chosenSql = repaired;
      }
    }

    if (lastError) {
      await this.recordUsage({ projectId, userId, sessionId, modelName: usedModelName, operation: 'ask_data', promptTokens, completionTokens, latencyMs: Date.now() - started });
      return {
        content: `已生成查询语句并尝试自动修复，但在数据源「${ds.name}」上执行仍失败：\n\n> ${lastError.message}\n\n你可以在下方点击「编辑 SQL 并重跑」手动微调语句。`,
        sql_query: chosenSql,
        result: null,
        chart: null,
        citations: [],
        followups: this.buildDataFollowups(question, schemaCtx, ds.name),
        trace,
      };
    }

    // 6. Synthesize grounded Chinese answer
    if (!llmAnswer) {
      const previewSummary = queryResult.rows.slice(0, 5).map((r, i) => {
        const pairs = queryResult.columns.slice(0, 4).map((c) => `${c}: **${r[c] ?? '-'}**`).join('，');
        return `${i + 1}. ${pairs}`;
      }).join('\n');
      llmAnswer = [
        `已完成针对数据源 **${ds.name}** 的只读问数查询${matchedSourceNote ? `（${matchedSourceNote}）` : ''}，共返回 **${queryResult.total_rows}** 条记录（耗时 ${queryResult.elapsed_ms}ms）：`,
        '',
        previewSummary || '当前查询条件未命中数据行。',
      ].join('\n');
    }

    await this.recordUsage({ projectId, userId, sessionId, modelName: usedModelName, operation: 'ask_data', promptTokens, completionTokens, latencyMs: Date.now() - started });
    return {
      content: llmAnswer,
      sql_query: chosenSql,
      result: queryResult,
      chart,
      citations: [],
      followups: this.buildDataFollowups(question, schemaCtx, ds.name),
      trace,
    };
  }

  /** Execute Ask-Doc via DSH Agentic PageIndex + Hybrid Retrieval */
  async askDoc({ projectId, userId, sessionId, question, kbId, onStep, onDelta }) {
    const started = Date.now();
    const trace = [];
    const emitStep = (stepObj) => {
      trace.push(stepObj);
      if (typeof onStep === 'function') {
        try { onStep(stepObj); } catch {}
      }
    };

    // 1. PageIndex Tree Navigation Step
    const tTree = Date.now();
    const treeRes = await this.toolPageIndexTree({ project_id: projectId, kb_id: kbId, query: question });
    emitStep({
      step: 1,
      tool: 'ng_pageindex_tree',
      duration_ms: Date.now() - tTree,
      summary: `PageIndex 扫描 ${treeRes.documents_scanned} 份文档目录树，锁定 ${treeRes.matched_nodes.filter((n) => n.score > 0).length} 个高相关章节节点`,
    });

    // 2. Hybrid RRF Retrieval Step (BM25 + Embedding Vector + PageIndex Outline Boost)
    const tChunk = Date.now();
    const chunkRes = await this.toolSearchDocChunks({
      project_id: projectId,
      kb_id: kbId,
      query: question,
      tree_hits: treeRes.matched_nodes,
      mode: 'pageindex_hybrid',
      top_k: 6,
    });
    emitStep({
      step: 2,
      tool: 'ng_search_doc_chunks',
      duration_ms: Date.now() - tChunk,
      summary: `${chunkRes.used_vector ? 'RRF 三路混合检索（BM25+向量+目录）' : 'RRF 混合检索（BM25+目录）'} ${chunkRes.total_candidates} 个分段，命中 ${chunkRes.hits.length} 条原件证据`,
    });

    // 3. PageIndex Exact Page Verification Step
    const citations = [];
    const seen = new Set();
    for (const h of chunkRes.hits) {
      const key = `${h.document_id}:${h.page_no}`;
      if (seen.has(key)) continue;
      seen.add(key);
      citations.push({
        index: citations.length + 1,
        document_id: h.document_id,
        kb_id: h.kb_id,
        filename: h.filename,
        page_no: h.page_no,
        heading: h.section_path || h.heading,
        chunk_type: h.chunk_type || 'text',
        has_page_image: Boolean(h.has_page_image),
        snippet: h.content.slice(0, 260),
        score: Number(h.score.toFixed(2)),
      });
      if (citations.length >= 4) break;
    }

    if (!citations.length && treeRes.matched_nodes.length) {
      const top = treeRes.matched_nodes[0];
      const readRes = await this.toolReadDocPages({ project_id: projectId, document_id: top.document_id, pages: [top.start_page] });
      emitStep({ step: 3, tool: 'ng_read_doc_pages', summary: `翻阅《${top.filename}》第 ${top.start_page} 页原件` });
      for (const p of readRes.pages || []) {
        citations.push({
          index: citations.length + 1,
          document_id: top.document_id,
          kb_id: top.kb_id,
          filename: top.filename,
          page_no: p.page,
          heading: p.title,
          snippet: String(p.content || '').slice(0, 260),
          score: Number((top.score || 1).toFixed(2)),
        });
      }
    }

    if (!citations.length) {
      await this.recordUsage({ projectId, userId, sessionId, modelName: 'dsh-pageindex-local', operation: 'ask_doc', promptTokens: 80, completionTokens: 40, latencyMs: Date.now() - started });
      return {
        content: '未在当前文档知识库中找到与该问题直接相关的原件段落。请确认已上传文档或在「文档知识库」中切换目标知识库后重试。',
        sql_query: '',
        result: null,
        chart: null,
        citations: [],
        followups: [],
        trace,
      };
    }

    // 4. Optional LLM grounded synthesis with citations
    const model = await this.resolveActiveLlm(projectId);
    let content = '';
    let usedModelName = 'dsh-pageindex-local';
    let promptTokens = Math.ceil((question.length + citations.map((c) => c.snippet.length).reduce((a, b) => a + b, 0)) / 3);
    let completionTokens = 160;

    let streamed = false;
    const canCallRemoteLlm = Boolean(
      model && (model.api_key || String(model.api_base || '').includes('127.0.0.1') || String(model.api_base || '').includes('localhost')),
    );
    if (canCallRemoteLlm) {
      try {
        const tLlm = Date.now();
        const evidence = citations.map((c) => `[${c.index}] 《${c.filename}》第 ${c.page_no} 页（${c.heading}）：\n${c.snippet}`).join('\n\n');
        const resp = await callOpenAiCompatibleStream({
          model,
          onDelta,
          messages: [
            { role: 'system', content: '你是 NeiGong-Data 的智能文档问答助手。严格依据给定原件证据用中文作答，并在对应结论后标注 [1]、[2] 页码引用，严禁编造证据中不存在的内容。' },
            { role: 'user', content: `问题：${question}\n\n已定位原件证据：\n${evidence}` },
          ],
        });
        if (resp.text) {
          content = resp.text;
          streamed = resp.streamed;
          usedModelName = model.model_name;
          promptTokens = resp?.usage?.prompt_tokens || promptTokens;
          completionTokens = resp?.usage?.completion_tokens || Math.ceil(resp.text.length / 3);
          emitStep({ step: trace.length + 1, tool: 'dsh_llm_synthesize', duration_ms: Date.now() - tLlm, summary: `基于 ${citations.length} 处原件页码证据由 ${model.model_name} 生成答复` });
        }
      } catch (err) {
        emitStep({ step: trace.length + 1, tool: 'dsh_llm_fallback', summary: `远端模型不可达（${err.message}），直接输出原件证据摘要` });
      }
    }

    if (!content) {
      const bullets = citations.map((c) => `- **《${c.filename}》第 ${c.page_no} 页** [${c.index}]（${c.heading}）：${c.snippet.replace(/\n+/g, ' ').slice(0, 180)}`).join('\n');
      content = `已通过 **章节目录 + 混合检索** 定位到 ${citations.length} 处直接相关的原件依据：\n\n${bullets}\n\n点击下方引用角标可核对原件整页画面与文本。`;
    }

    await this.recordUsage({ projectId, userId, sessionId, modelName: usedModelName, operation: 'ask_doc', promptTokens, completionTokens, latencyMs: Date.now() - started });
    return {
      content,
      streamed,
      sql_query: '',
      result: null,
      chart: null,
      citations,
      followups: this.buildDocFollowups(citations),
      trace,
    };
  }

  /**
   * Unified Smart Auto-Router (Hybrid Ask):
   * Automatically routes between Data (SQL), Documents (RAG), or BOTH in a single unified answer!
   */
  async askHybrid({ projectId, userId, sessionId, question, datasourceId, kbId, rlsContext = null, onStep, onDelta }) {
    const q = String(question || '').trim();
    const hasDataIntent = /营收|毛利|订单|预算|执行率|排名|趋势|按月|月份|大区|事业部|金额|成本|同比|环比|统计|汇总|总计|求和|明细|前\s*\d+|top\s*\d+|多少条|几条|平均|sql|表/i.test(q);
    const hasDocIntent = /规定|制度|标准|红线|预警|政策|流程|报销|差旅|住宿|交通|审批|手册|条款|白皮书|脱敏|分级|绝密|密钥|轮换|审计|怎么申请|要求|规范|权限|多少天|上限/i.test(q);

    const [dsCountRes, kbCountRes] = await Promise.all([
      this.pool.query(`SELECT count(*)::int AS c FROM public.ng_datasources WHERE project_id=$1`, [projectId]),
      this.pool.query(`SELECT count(*)::int AS c FROM public.ng_documents WHERE project_id=$1 AND status='ready'`, [projectId]),
    ]);
    const hasDs = (dsCountRes.rows[0]?.c || 0) > 0;
    const hasDocs = (kbCountRes.rows[0]?.c || 0) > 0;

    let route = 'ask_data';
    if (hasDataIntent && hasDocIntent && hasDs && hasDocs) {
      route = 'hybrid';
    } else if (hasDocIntent && !hasDataIntent && hasDocs) {
      route = 'ask_doc';
    } else if (hasDataIntent && hasDs) {
      route = 'ask_data';
    } else if (hasDocs && !hasDs) {
      route = 'ask_doc';
    } else if (hasDocs && hasDs) {
      // Probe document hit score when ambiguous
      const probe = await this.toolSearchDocChunks({ project_id: projectId, kb_id: kbId, query: q, top_k: 2 });
      route = (probe.hits?.[0]?.score || 0) >= 8 ? 'ask_doc' : 'ask_data';
    }

    const emitRoute = (summary) => {
      if (typeof onStep === 'function') {
        try { onStep({ step: 0, tool: 'dsh_intent_router', duration_ms: 2, summary }); } catch {}
      }
    };

    if (route === 'ask_data') {
      emitRoute('智能路由：识别为结构化数据查询，调度只读 NL2SQL 引擎');
      return this.askData({ projectId, userId, sessionId, question: q, datasourceId, rlsContext, onStep, onDelta });
    }
    if (route === 'ask_doc') {
      emitRoute('智能路由：识别为制度与文档检索，调度混合知识库引擎');
      return this.askDoc({ projectId, userId, sessionId, question: q, kbId, onStep, onDelta });
    }

    // True Hybrid Execution: run BOTH Data + Policy Document evidence in parallel!
    emitRoute('智能路由：识别为「数据 + 制度」复合问题，并行执行只读 SQL 与文档溯源');
    const [dataRes, docRes] = await Promise.all([
      this.askData({ projectId, userId, sessionId, question: q, datasourceId, rlsContext, onStep }),
      this.askDoc({ projectId, userId, sessionId, question: q, kbId, onStep }),
    ]);

    const mergedTrace = [
      { step: 1, tool: 'dsh_intent_router', duration_ms: 2, summary: '识别为「数据 + 文档」复合分析，并行调度问数与知识库双引擎' },
      ...(dataRes.trace || []).map((t, i) => ({ ...t, step: i + 2 })),
      ...(docRes.trace || []).map((t, i) => ({ ...t, step: (dataRes.trace?.length || 0) + i + 2 })),
    ];

    const combinedContent = [
      `### 数据查询结论\n${dataRes.content}`,
      docRes.citations?.length ? `### 制度与文档依据\n${docRes.content}` : '',
    ].filter(Boolean).join('\n\n');

    return {
      content: combinedContent,
      streamed: false,
      sql_query: dataRes.sql_query || '',
      result: dataRes.result || null,
      chart: dataRes.chart || null,
      citations: docRes.citations || [],
      followups: [...(dataRes.followups || []).slice(0, 2), ...(docRes.followups || []).slice(0, 1)],
      trace: mergedTrace,
      routed_mode: 'hybrid',
    };
  }
}

export function createNeiGongAgentPlugin({ pool }) {
  return {
    name: 'neigong-data-agent-runtime',
    inject: ['tools'],
    apply(ctx) {
      new NeiGongAgentRuntime(ctx, { pool });
    },
  };
}
