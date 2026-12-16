import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import Busboy from 'busboy';
import { ok, fail, readJsonBody } from '../core/http.js';
import { encryptSecret, loadDatasourceMaskRules, applyColumnMasking } from '../core/crypto.js';
import {
  SUPPORTED_DB_TYPES,
  importTabularToSqlite,
  introspectMetadata,
  runReadOnlyQuery,
  testConnection,
} from '../engines/datasource.js';
import { normalizeRlsConfig } from '../engines/rls.js';

function parseUpload(req) {
  return new Promise((resolve, reject) => {
    const fields = {};
    let file = null;
    const bb = Busboy({ headers: req.headers, limits: { fileSize: 64 * 1024 * 1024, files: 1 } });
    bb.on('field', (k, v) => { fields[k] = v; });
    bb.on('file', (_n, stream, info) => {
      const chunks = [];
      let filename = info.filename || 'data.csv';
      try {
        const decoded = Buffer.from(filename, 'latin1').toString('utf8');
        if (/[\u4e00-\u9fa5]/.test(decoded)) filename = decoded;
      } catch {}
      stream.on('data', (c) => chunks.push(c));
      stream.on('end', () => { file = { filename, buffer: Buffer.concat(chunks) }; });
    });
    bb.on('error', reject);
    bb.on('finish', () => {
      if (!file) return reject(Object.assign(new Error('请选择 CSV 或 Excel 文件'), { status: 400 }));
      resolve({ fields, file });
    });
    req.pipe(bb);
  });
}

export function createDatasourcesSemanticsApiPlugin({ pool, storageDir }) {
  return {
    name: 'neigong-data-api-datasources-semantics',
    inject: ['httpRoutes', 'identity', 'neigongAgent'],
    apply(ctx) {
      const reg = (m, p, h) => ctx.effect(() => ctx.httpRoutes.register(m, p, h), `api.dsSem.${m}.${p}`);

      const syncDatasourceTables = async (projectId, ds) => {
        const tables = await introspectMetadata(ds);
        for (const t of tables) {
          const existing = await pool.query(
            `SELECT id, display_name, description, primary_time_column, columns_json FROM public.ng_table_schemas
             WHERE datasource_id=$1 AND schema_name=$2 AND table_name=$3 LIMIT 1`,
            [ds.id, t.schema_name, t.table_name],
          );
          if (existing.rows.length) {
            const prevCols = new Map((existing.rows[0].columns_json || []).map((c) => [c.name, c]));
            const merged = t.columns.map((c) => {
              const prev = prevCols.get(c.name);
              return prev ? { ...c, display_name: prev.display_name || c.display_name, description: prev.description || c.description, code_values: prev.code_values || '', is_visible: prev.is_visible !== false } : c;
            });
            await pool.query(
              `UPDATE public.ng_table_schemas SET row_count=$2, columns_json=$3::jsonb, updated_at=NOW() WHERE id=$1`,
              [existing.rows[0].id, t.row_count, JSON.stringify(merged)],
            );
          } else {
            await pool.query(
              `INSERT INTO public.ng_table_schemas(id, project_id, datasource_id, schema_name, table_name, display_name, description, row_count, columns_json)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb)`,
              [randomUUID(), projectId, ds.id, t.schema_name, t.table_name, t.table_name, t.description || '', t.row_count, JSON.stringify(t.columns)],
            );
          }
        }
        await pool.query(`UPDATE public.ng_datasources SET last_synced_at=NOW(), status='ready', updated_at=NOW() WHERE id=$1`, [ds.id]);
        return tables.length;
      };

      // ---- DataSources ----
      reg('GET', '/api/datasources/types', async (req, res) => {
        await ctx.identity.authenticateRequest(req.headers);
        ok(res, SUPPORTED_DB_TYPES);
      });

      reg('GET', '/api/projects/:projectId/datasources', async (req, res, p) => {
        await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['ask_data'] });
        const { rows } = await pool.query(`
          SELECT d.id, d.project_id, d.name, d.db_type, d.host, d.port, d.database_name, d.username, d.file_path, d.description, d.status, d.last_synced_at, d.created_at,
                 (SELECT count(*)::int FROM public.ng_table_schemas t WHERE t.datasource_id = d.id) AS table_count,
                 (SELECT count(*)::int FROM public.ng_table_schemas t WHERE t.datasource_id = d.id AND t.is_enabled = TRUE) AS enabled_table_count,
                 (SELECT count(*)::int FROM public.ng_table_relations r WHERE r.datasource_id = d.id) AS relation_count,
                 (SELECT count(*)::int FROM public.ng_metrics m WHERE m.project_id = d.project_id AND (m.datasource_id = d.id OR m.datasource_id IS NULL)) AS metric_count,
                 (SELECT count(*)::int FROM public.ng_sql_examples e WHERE e.project_id = d.project_id AND (e.datasource_id = d.id OR e.datasource_id IS NULL)) AS example_count,
                 (SELECT count(*)::int FROM public.ng_benchmarks b WHERE b.project_id = d.project_id AND (b.datasource_id = d.id OR b.datasource_id IS NULL)) AS benchmark_count
          FROM public.ng_datasources d WHERE d.project_id=$1 ORDER BY d.created_at ASC
        `, [p.projectId]);
        ok(res, rows);
      });

      reg('POST', '/api/projects/:projectId/datasources/test', async (req, res, p) => {
        await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['data_manage'] });
        const body = await readJsonBody(req);
        const result = await testConnection(body);
        ok(res, result, '连接测试通过');
      });

      reg('POST', '/api/projects/:projectId/datasources', async (req, res, p) => {
        const principal = await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['data_manage'] });
        const body = await readJsonBody(req);
        const name = String(body.name || '').trim();
        const dbType = String(body.db_type || '').toLowerCase();
        if (!name || !dbType) return fail(res, 422, '请填写数据源名称和类型');
        const id = randomUUID();
        const { rows } = await pool.query(
          `INSERT INTO public.ng_datasources(id, project_id, name, db_type, host, port, database_name, username, password, file_path, description, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
          [id, p.projectId, name, dbType, body.host || '', body.port ? Number(body.port) : null, body.database_name || '', body.username || '', encryptSecret(body.password || ''), body.file_path || '', body.description || '', principal.userId],
        );
        let syncedTables = 0;
        try {
          syncedTables = await syncDatasourceTables(p.projectId, rows[0]);
        } catch {}
        ok(res, { ...rows[0], password: '', table_count: syncedTables }, '数据源已创建');
      });

      reg('POST', '/api/projects/:projectId/datasources/upload', async (req, res, p) => {
        const principal = await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['data_manage'] });
        const { fields, file } = await parseUpload(req);
        const targetDir = join(storageDir, 'uploads', p.projectId, 'databases');
        const name = String(fields.name || file.filename.replace(/\.[^.]+$/, '')).trim();
        const { filePath, importedTables } = importTabularToSqlite({
          buffer: file.buffer,
          filename: file.filename,
          targetDir,
          dbName: name,
        });
        const id = randomUUID();
        const { rows } = await pool.query(
          `INSERT INTO public.ng_datasources(id, project_id, name, db_type, database_name, file_path, description, created_by)
           VALUES ($1,$2,$3,'sqlite',$4,$5,$6,$7) RETURNING *`,
          [id, p.projectId, name, file.filename, filePath, `由 ${file.filename} 自动导入建库`, principal.userId],
        );
        const synced = await syncDatasourceTables(p.projectId, rows[0]);
        ok(res, { ...rows[0], imported_tables: importedTables, table_count: synced }, '文件已自动导入为 SQLite 数据源');
      });

      reg('PUT', '/api/projects/:projectId/datasources/:dsId', async (req, res, p) => {
        await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['data_manage'] });
        const body = await readJsonBody(req);
        const { rows } = await pool.query(
          `UPDATE public.ng_datasources
           SET name=COALESCE($3, name), description=COALESCE($4, description), host=COALESCE($5, host),
               port=COALESCE($6, port), database_name=COALESCE($7, database_name), username=COALESCE($8, username),
               password=CASE WHEN $9::text IS NOT NULL AND $9::text <> '' THEN $9 ELSE password END,
               updated_at=NOW()
           WHERE id=$1 AND project_id=$2 RETURNING id, project_id, name, db_type, host, port, database_name, username, file_path, description, status, last_synced_at`,
          [p.dsId, p.projectId, body.name ?? null, body.description ?? null, body.host ?? null, body.port ? Number(body.port) : null, body.database_name ?? null, body.username ?? null, body.password ? encryptSecret(body.password) : null],
        );
        if (!rows.length) return fail(res, 404, '数据源不存在');
        ok(res, rows[0], '数据源已更新');
      });

      reg('DELETE', '/api/projects/:projectId/datasources/:dsId', async (req, res, p) => {
        await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['data_manage'] });
        await pool.query(`DELETE FROM public.ng_datasources WHERE id=$1 AND project_id=$2`, [p.dsId, p.projectId]);
        ok(res, null, '数据源已删除');
      });

      reg('POST', '/api/projects/:projectId/datasources/:dsId/sync', async (req, res, p) => {
        await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['data_manage'] });
        const { rows } = await pool.query(`SELECT * FROM public.ng_datasources WHERE id=$1 AND project_id=$2`, [p.dsId, p.projectId]);
        if (!rows.length) return fail(res, 404, '数据源不存在');
        const count = await syncDatasourceTables(p.projectId, rows[0]);
        ok(res, { synced_tables: count }, `已同步 ${count} 张数据表`);
      });

      reg('GET', '/api/projects/:projectId/datasources/:dsId/tables', async (req, res, p) => {
        await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['ask_data'] });
        const { rows } = await pool.query(
          `SELECT * FROM public.ng_table_schemas WHERE project_id=$1 AND datasource_id=$2 ORDER BY table_name ASC`,
          [p.projectId, p.dsId],
        );
        ok(res, rows);
      });

      reg('PUT', '/api/projects/:projectId/tables/:tableId', async (req, res, p) => {
        await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['data_manage'] });
        const body = await readJsonBody(req);
        const cols = body.columns_json ?? body.columns;
        const rls = normalizeRlsConfig({
          rls_column: body.rls_column,
          rls_claim: body.rls_claim,
          rls_bypass_admin: body.rls_bypass_admin,
        });
        const { rows } = await pool.query(
          `UPDATE public.ng_table_schemas
           SET display_name=COALESCE($3, display_name), description=COALESCE($4, description),
               primary_time_column=COALESCE($5, primary_time_column),
               columns_json=COALESCE($6::jsonb, columns_json),
               is_enabled=COALESCE($7, is_enabled),
               rls_column=COALESCE($8, rls_column),
               rls_claim=COALESCE($9, rls_claim),
               rls_bypass_admin=COALESCE($10, rls_bypass_admin),
               updated_at=NOW()
           WHERE id=$1 AND project_id=$2 RETURNING *`,
          [
            p.tableId,
            p.projectId,
            body.display_name ?? null,
            body.description ?? null,
            body.primary_time_column ?? null,
            Array.isArray(cols) ? JSON.stringify(cols) : null,
            typeof body.is_enabled === 'boolean' ? body.is_enabled : null,
            rls.rls_column,
            rls.rls_claim,
            rls.rls_bypass_admin,
          ],
        );
        if (!rows.length) return fail(res, 404, '表元数据不存在');
        ok(res, rows[0], '表与字段语义及行级安全已保存');
      });

      reg('GET', '/api/projects/:projectId/tables/:tableId/preview', async (req, res, p) => {
        await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['ask_data'] });
        const { rows: tRows } = await pool.query(
          `SELECT * FROM public.ng_table_schemas WHERE id=$1 AND project_id=$2`,
          [p.tableId, p.projectId],
        );
        if (!tRows.length) return fail(res, 404, '表元数据不存在');
        const tbl = tRows[0];
        const { rows: dsRows } = await pool.query(
          `SELECT * FROM public.ng_datasources WHERE id=$1 AND project_id=$2`,
          [tbl.datasource_id, p.projectId],
        );
        if (!dsRows.length) return fail(res, 404, '关联数据源不存在');
        const ds = dsRows[0];
        const safeId = (s) => String(s || '').replace(/[^a-zA-Z0-9_\u4e00-\u9fa5-]/g, '');
        const quote = (s) => (ds.db_type === 'mysql' ? `\`${safeId(s)}\`` : `"${safeId(s)}"`);
        const fullRef = ds.db_type === 'sqlite' || !tbl.schema_name || tbl.schema_name === 'main'
          ? quote(tbl.table_name)
          : `${quote(tbl.schema_name)}.${quote(tbl.table_name)}`;
        const result = await runReadOnlyQuery(ds, `SELECT * FROM ${fullRef} LIMIT 10`, { maxRows: 10 });
        const maskMap = await loadDatasourceMaskRules(pool, p.projectId, ds.id);
        const masked = applyColumnMasking(result.rows, maskMap);
        ok(res, { ...result, rows: masked.rows, masked_columns: masked.masked_columns });
      });

      reg('GET', '/api/projects/:projectId/datasources/:dsId/relations', async (req, res, p) => {
        await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['ask_data'] });
        const { rows } = await pool.query(
          `SELECT * FROM public.ng_table_relations WHERE project_id=$1 AND datasource_id=$2 ORDER BY created_at DESC`,
          [p.projectId, p.dsId],
        );
        ok(res, rows);
      });

      reg('POST', '/api/projects/:projectId/datasources/:dsId/relations', async (req, res, p) => {
        await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['data_manage'] });
        const b = await readJsonBody(req);
        if (!b.from_table || !b.from_column || !b.to_table || !b.to_column) return fail(res, 422, '请填写完整的关联表与字段');
        const { rows } = await pool.query(
          `INSERT INTO public.ng_table_relations(id, project_id, datasource_id, from_table, from_column, to_table, to_column, join_type, description)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
          [randomUUID(), p.projectId, p.dsId, b.from_table, b.from_column, b.to_table, b.to_column, b.join_type || 'N:1', b.description || ''],
        );
        ok(res, rows[0], '表间 MDL 关联已添加');
      });

      reg('DELETE', '/api/projects/:projectId/relations/:relId', async (req, res, p) => {
        await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['data_manage'] });
        await pool.query(`DELETE FROM public.ng_table_relations WHERE id=$1 AND project_id=$2`, [p.relId, p.projectId]);
        ok(res, null, '关联已删除');
      });

      reg('POST', '/api/projects/:projectId/datasources/:dsId/query', async (req, res, p) => {
        await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['ask_data'] });
        const body = await readJsonBody(req);
        const { rows } = await pool.query(`SELECT * FROM public.ng_datasources WHERE id=$1 AND project_id=$2`, [p.dsId, p.projectId]);
        if (!rows.length) return fail(res, 404, '数据源不存在');
        const result = await runReadOnlyQuery(rows[0], body.sql, { maxRows: 500 });
        const maskMap = await loadDatasourceMaskRules(pool, p.projectId, rows[0].id);
        const masked = applyColumnMasking(result.rows, maskMap);
        ok(res, { ...result, rows: masked.rows, masked_columns: masked.masked_columns });
      });

      // ---- MDL Metrics ----
      reg('GET', '/api/projects/:projectId/metrics', async (req, res, p, url) => {
        await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['ask_data'] });
        const dsId = url?.searchParams?.get('datasource_id') || null;
        const { rows } = await pool.query(
          `SELECT * FROM public.ng_metrics
           WHERE project_id=$1 AND ($2::text IS NULL OR datasource_id=$2 OR datasource_id IS NULL)
           ORDER BY updated_at DESC`,
          [p.projectId, dsId],
        );
        ok(res, rows);
      });

      reg('POST', '/api/projects/:projectId/metrics', async (req, res, p) => {
        const principal = await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['data_manage'] });
        const b = await readJsonBody(req);
        if (!b.name || !b.sql_formula) return fail(res, 422, '指标名称和 SQL 计算口径必填');
        const { rows } = await pool.query(
          `INSERT INTO public.ng_metrics(id, project_id, datasource_id, name, aliases_json, category, sql_formula, description, related_tables_json, created_by)
           VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9::jsonb,$10) RETURNING *`,
          [randomUUID(), p.projectId, b.datasource_id || null, b.name.trim(), JSON.stringify(b.aliases || []), b.category || '通用指标', b.sql_formula, b.description || '', JSON.stringify(b.related_tables || []), principal.userId],
        );
        ok(res, rows[0], '指标已创建');
      });

      reg('PUT', '/api/projects/:projectId/metrics/:id', async (req, res, p) => {
        await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['data_manage'] });
        const b = await readJsonBody(req);
        const { rows } = await pool.query(
          `UPDATE public.ng_metrics
           SET name=COALESCE($3, name), datasource_id=COALESCE($4, datasource_id), aliases_json=COALESCE($5::jsonb, aliases_json),
               category=COALESCE($6, category), sql_formula=COALESCE($7, sql_formula), description=COALESCE($8, description),
               related_tables_json=COALESCE($9::jsonb, related_tables_json), is_active=COALESCE($10, is_active), updated_at=NOW()
           WHERE id=$1 AND project_id=$2 RETURNING *`,
          [p.id, p.projectId, b.name ?? null, b.datasource_id ?? null, b.aliases ? JSON.stringify(b.aliases) : null, b.category ?? null, b.sql_formula ?? null, b.description ?? null, b.related_tables ? JSON.stringify(b.related_tables) : null, typeof b.is_active === 'boolean' ? b.is_active : null],
        );
        ok(res, rows[0], '指标已更新');
      });

      reg('DELETE', '/api/projects/:projectId/metrics/:id', async (req, res, p) => {
        await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['data_manage'] });
        await pool.query(`DELETE FROM public.ng_metrics WHERE id=$1 AND project_id=$2`, [p.id, p.projectId]);
        ok(res, null, '指标已删除');
      });

      reg('POST', '/api/projects/:projectId/metrics/:id/verify', async (req, res, p) => {
        await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['data_manage'] });
        const { rows: mRows } = await pool.query(`SELECT * FROM public.ng_metrics WHERE id=$1 AND project_id=$2`, [p.id, p.projectId]);
        if (!mRows.length) return fail(res, 404, '指标不存在');
        const metric = mRows[0];
        const dsRes = metric.datasource_id
          ? await pool.query(`SELECT * FROM public.ng_datasources WHERE id=$1 AND project_id=$2`, [metric.datasource_id, p.projectId])
          : await pool.query(`SELECT * FROM public.ng_datasources WHERE project_id=$1 ORDER BY created_at ASC LIMIT 1`, [p.projectId]);
        if (!dsRes.rows.length) return fail(res, 400, '请先绑定项目数据源');
        const result = await runReadOnlyQuery(dsRes.rows[0], metric.sql_formula, { maxRows: 50 });
        await pool.query(`UPDATE public.ng_metrics SET is_verified=TRUE, updated_at=NOW() WHERE id=$1`, [metric.id]);
        ok(res, result, '指标口径试跑验证通过');
      });

      // ---- Glossary ----
      reg('GET', '/api/projects/:projectId/glossary', async (req, res, p) => {
        await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['ask_data'] });
        const { rows } = await pool.query(`SELECT * FROM public.ng_glossary WHERE project_id=$1 ORDER BY updated_at DESC`, [p.projectId]);
        ok(res, rows);
      });

      reg('POST', '/api/projects/:projectId/glossary', async (req, res, p) => {
        const principal = await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['data_manage'] });
        const b = await readJsonBody(req);
        if (!b.term) return fail(res, 422, '词条术语必填');
        const { rows } = await pool.query(
          `INSERT INTO public.ng_glossary(id, project_id, term, synonyms_json, definition, filter_sql, scope, created_by)
           VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7,$8) RETURNING *`,
          [randomUUID(), p.projectId, b.term.trim(), JSON.stringify(b.synonyms || []), b.definition || '', b.filter_sql || '', b.scope || 'project', principal.userId],
        );
        ok(res, rows[0], '业务词典已添加');
      });

      reg('PUT', '/api/projects/:projectId/glossary/:id', async (req, res, p) => {
        await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['data_manage'] });
        const b = await readJsonBody(req);
        const { rows } = await pool.query(
          `UPDATE public.ng_glossary SET term=COALESCE($3,term), synonyms_json=COALESCE($4::jsonb,synonyms_json), definition=COALESCE($5,definition), filter_sql=COALESCE($6,filter_sql), scope=COALESCE($7,scope), is_active=COALESCE($8,is_active), updated_at=NOW()
           WHERE id=$1 AND project_id=$2 RETURNING *`,
          [p.id, p.projectId, b.term ?? null, b.synonyms ? JSON.stringify(b.synonyms) : null, b.definition ?? null, b.filter_sql ?? null, b.scope ?? null, typeof b.is_active === 'boolean' ? b.is_active : null],
        );
        ok(res, rows[0], '词条已更新');
      });

      reg('DELETE', '/api/projects/:projectId/glossary/:id', async (req, res, p) => {
        await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['data_manage'] });
        await pool.query(`DELETE FROM public.ng_glossary WHERE id=$1 AND project_id=$2`, [p.id, p.projectId]);
        ok(res, null, '词条已删除');
      });

      // ---- Vanna SQL Examples ----
      reg('GET', '/api/projects/:projectId/examples', async (req, res, p, url) => {
        await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['ask_data'] });
        const dsId = url?.searchParams?.get('datasource_id') || null;
        const { rows } = await pool.query(
          `SELECT * FROM public.ng_sql_examples
           WHERE project_id=$1 AND ($2::text IS NULL OR datasource_id=$2 OR datasource_id IS NULL)
           ORDER BY updated_at DESC`,
          [p.projectId, dsId],
        );
        ok(res, rows);
      });

      reg('POST', '/api/projects/:projectId/examples', async (req, res, p) => {
        const principal = await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['data_manage'] });
        const b = await readJsonBody(req);
        if (!b.question || !b.sql_query) return fail(res, 422, '问题和 SQL 样例必填');
        const { rows } = await pool.query(
          `INSERT INTO public.ng_sql_examples(id, project_id, datasource_id, question, sql_query, explanation, tags_json, source, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9) RETURNING *`,
          [randomUUID(), p.projectId, b.datasource_id || null, b.question.trim(), b.sql_query, b.explanation || '', JSON.stringify(b.tags || []), b.source || 'manual', principal.userId],
        );
        ok(res, rows[0], 'SQL 样例已保存');
      });

      reg('PUT', '/api/projects/:projectId/examples/:id', async (req, res, p) => {
        await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['data_manage'] });
        const b = await readJsonBody(req);
        const { rows } = await pool.query(
          `UPDATE public.ng_sql_examples SET question=COALESCE($3,question), sql_query=COALESCE($4,sql_query), explanation=COALESCE($5,explanation), tags_json=COALESCE($6::jsonb,tags_json), is_active=COALESCE($7,is_active), updated_at=NOW()
           WHERE id=$1 AND project_id=$2 RETURNING *`,
          [p.id, p.projectId, b.question ?? null, b.sql_query ?? null, b.explanation ?? null, b.tags ? JSON.stringify(b.tags) : null, typeof b.is_active === 'boolean' ? b.is_active : null],
        );
        ok(res, rows[0], 'SQL 样例已更新');
      });

      reg('DELETE', '/api/projects/:projectId/examples/:id', async (req, res, p) => {
        await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['data_manage'] });
        await pool.query(`DELETE FROM public.ng_sql_examples WHERE id=$1 AND project_id=$2`, [p.id, p.projectId]);
        ok(res, null, 'SQL 样例已删除');
      });

      // ---- Disambiguation Memories ----
      reg('GET', '/api/projects/:projectId/memories', async (req, res, p) => {
        await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['ask_data'] });
        const { rows } = await pool.query(`SELECT * FROM public.ng_memories WHERE project_id=$1 ORDER BY updated_at DESC`, [p.projectId]);
        ok(res, rows);
      });

      reg('POST', '/api/projects/:projectId/memories', async (req, res, p) => {
        const principal = await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['data_manage'] });
        const b = await readJsonBody(req);
        if (!b.phrase || !b.canonical_value) return fail(res, 422, '口语简称与标准库值必填');
        const { rows } = await pool.query(
          `INSERT INTO public.ng_memories(id, project_id, phrase, canonical_value, target_table, target_column, notes, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
          [randomUUID(), p.projectId, b.phrase.trim(), b.canonical_value.trim(), b.target_table || '', b.target_column || '', b.notes || '', principal.userId],
        );
        ok(res, rows[0], '消歧记忆已添加');
      });

      reg('DELETE', '/api/projects/:projectId/memories/:id', async (req, res, p) => {
        await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['data_manage'] });
        await pool.query(`DELETE FROM public.ng_memories WHERE id=$1 AND project_id=$2`, [p.id, p.projectId]);
        ok(res, null, '消歧记忆已删除');
      });

      // ---- Benchmarks ----
      reg('GET', '/api/projects/:projectId/benchmarks', async (req, res, p, url) => {
        await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['ask_data'] });
        const dsId = url?.searchParams?.get('datasource_id') || null;
        const { rows } = await pool.query(
          `SELECT * FROM public.ng_benchmarks
           WHERE project_id=$1 AND ($2::text IS NULL OR datasource_id=$2 OR datasource_id IS NULL)
           ORDER BY created_at DESC`,
          [p.projectId, dsId],
        );
        ok(res, rows);
      });

      reg('POST', '/api/projects/:projectId/benchmarks', async (req, res, p) => {
        await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['data_manage'] });
        const b = await readJsonBody(req);
        if (!b.question) return fail(res, 422, '评测问题必填');
        const { rows } = await pool.query(
          `INSERT INTO public.ng_benchmarks(id, project_id, datasource_id, question, expected_sql, expected_answer, tags_json)
           VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb) RETURNING *`,
          [randomUUID(), p.projectId, b.datasource_id || null, b.question.trim(), b.expected_sql || '', b.expected_answer || '', JSON.stringify(b.tags || [])],
        );
        ok(res, rows[0], '评测题已添加');
      });

      reg('DELETE', '/api/projects/:projectId/benchmarks/:id', async (req, res, p) => {
        await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['data_manage'] });
        await pool.query(`DELETE FROM public.ng_benchmarks WHERE id=$1 AND project_id=$2`, [p.id, p.projectId]);
        ok(res, null, '评测题已删除');
      });

      reg('POST', '/api/projects/:projectId/benchmarks/run', async (req, res, p) => {
        const principal = await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['data_manage'] });
        const b = await readJsonBody(req).catch(() => ({}));
        const dsId = b?.datasource_id || null;
        const { rows: cases } = await pool.query(
          `SELECT * FROM public.ng_benchmarks
           WHERE project_id=$1 AND ($2::text IS NULL OR datasource_id=$2 OR datasource_id IS NULL)
           ORDER BY created_at ASC`,
          [p.projectId, dsId],
        );
        let passed = 0;
        let totalLatencyMs = 0;
        const suiteStarted = Date.now();
        const results = [];
        for (const c of cases) {
          const t0 = Date.now();
          const out = await ctx.neigongAgent.askData({
            projectId: p.projectId,
            userId: principal.userId,
            sessionId: null,
            question: c.question,
            datasourceId: c.datasource_id || dsId,
          });
          const latencyMs = Date.now() - t0;
          totalLatencyMs += latencyMs;
          const rowCount = Number(out.result?.total_rows ?? out.result?.rows?.length ?? 0);
          const hasRows = Boolean(out.result && rowCount >= 0);
          const expectedHint = String(c.expected_answer || '').trim();
          const answerMatched = !expectedHint || out.content.includes(expectedHint) || JSON.stringify(out.result?.rows || []).includes(expectedHint);
          const okCase = hasRows && answerMatched;
          const score = okCase ? 1.0 : hasRows ? 0.6 : 0.0;
          if (okCase) passed++;
          await pool.query(
            `UPDATE public.ng_benchmarks SET last_status=$2, last_sql=$3, last_answer=$4, last_score=$5, last_run_at=NOW(), updated_at=NOW() WHERE id=$1`,
            [c.id, okCase ? 'passed' : 'failed', out.sql_query || '', out.content.slice(0, 600), score],
          );
          results.push({
            id: c.id,
            question: c.question,
            status: okCase ? 'passed' : 'failed',
            score,
            latency_ms: latencyMs,
            row_count: rowCount,
            sql: out.sql_query || '',
            expected_answer: expectedHint,
          });
        }
        const totalDurationMs = Date.now() - suiteStarted;
        const avgLatencyMs = cases.length ? Math.round(totalLatencyMs / cases.length) : 0;
        ok(
          res,
          {
            total: cases.length,
            passed,
            failed: cases.length - passed,
            pass_rate: cases.length ? Number((passed / cases.length).toFixed(2)) : 0,
            avg_latency_ms: avgLatencyMs,
            total_duration_ms: totalDurationMs,
            executed_at: new Date().toISOString(),
            results,
          },
          '评测跑分已完成',
        );
      });

      // ---- Agent Settings ----
      reg('GET', '/api/projects/:projectId/agent-settings', async (req, res, p) => {
        await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['ask_data'] });
        const { rows } = await pool.query(`SELECT * FROM public.ng_agent_settings WHERE project_id=$1`, [p.projectId]);
        ok(res, rows[0] || { project_id: p.projectId, system_rules: '', output_format: '', preset_questions_json: [], default_llm_model_id: null, default_embedding_model_id: null });
      });

      reg('PUT', '/api/projects/:projectId/agent-settings', async (req, res, p) => {
        await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['data_manage'] });
        const b = await readJsonBody(req);
        const { rows } = await pool.query(
          `INSERT INTO public.ng_agent_settings(project_id, system_rules, output_format, preset_questions_json, default_llm_model_id, default_embedding_model_id, updated_at)
           VALUES ($1,$2,$3,$4::jsonb,$5,$6,NOW())
           ON CONFLICT (project_id) DO UPDATE SET
             system_rules=EXCLUDED.system_rules, output_format=EXCLUDED.output_format,
             preset_questions_json=EXCLUDED.preset_questions_json,
             default_llm_model_id=EXCLUDED.default_llm_model_id,
             default_embedding_model_id=EXCLUDED.default_embedding_model_id,
             updated_at=NOW()
           RETURNING *`,
          [p.projectId, b.system_rules || '', b.output_format || '', JSON.stringify(b.preset_questions || b.preset_questions_json || []), b.default_llm_model_id || null, b.default_embedding_model_id || null],
        );
        ok(res, rows[0], 'Agent 与问数配置已保存');
      });
    },
  };
}
