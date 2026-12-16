import { randomUUID } from 'node:crypto';
import { createReadStream, existsSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import Busboy from 'busboy';
import { ok, fail, readJsonBody } from '../core/http.js';
import {
  DEFAULT_CHUNK_CONFIG,
  normalizeChunkConfig,
  sha256Buffer,
  persistDocumentFile,
  parseDocument,
  buildPageIndexTree,
  chunkPages,
  embedTexts,
  estimateTokenCount,
  extractKeywords,
} from '../engines/pageindex.js';
import { runReadOnlyQuery, assertReadOnlySql } from '../engines/datasource.js';
import { inferChartSpec } from '../engines/dsh-runtime.js';
import { loadDatasourceMaskRules, applyColumnMasking } from '../core/crypto.js';

function readDocUpload(req) {
  const ct = String(req.headers['content-type'] || '');
  if (!ct.toLowerCase().includes('multipart/form-data')) {
    return readJsonBody(req).then((body) => ({
      filename: body.filename || 'document.md',
      mimeType: body.mime_type || 'text/markdown',
      buffer: Buffer.from(String(body.content || ''), 'utf8'),
    }));
  }
  return new Promise((resolve, reject) => {
    let file = null;
    const bb = Busboy({ headers: req.headers, limits: { fileSize: 64 * 1024 * 1024, files: 1 } });
    bb.on('file', (_name, stream, info) => {
      const chunks = [];
      let filename = info.filename || 'document.bin';
      try {
        const decoded = Buffer.from(filename, 'latin1').toString('utf8');
        if (/[\u4e00-\u9fa5]/.test(decoded)) filename = decoded;
      } catch {}
      stream.on('data', (c) => chunks.push(c));
      stream.on('end', () => { file = { filename, mimeType: info.mimeType || 'application/octet-stream', buffer: Buffer.concat(chunks) }; });
    });
    bb.on('error', reject);
    bb.on('finish', () => {
      if (!file) return reject(Object.assign(new Error('请上传文档文件'), { status: 400 }));
      resolve(file);
    });
    req.pipe(bb);
  });
}

function sendSse(res, event, data) {
  if (res.writableEnded) return;
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function headersWithQueryToken(req, url) {
  const qToken = url?.searchParams?.get('token');
  if (req.headers.authorization || !qToken) return req.headers;
  return { ...req.headers, authorization: `Bearer ${qToken}` };
}

export function createKnowledgeChatApiPlugin({ pool, storageDir = '' }) {
  // Bounded-concurrency async document ingestion worker queue
  const queue = [];
  let activeJobs = 0;
  const MAX_CONCURRENCY = 2;

  function enqueueJob(fn) {
    queue.push(fn);
    drainQueue();
  }

  function drainQueue() {
    while (activeJobs < MAX_CONCURRENCY && queue.length > 0) {
      const job = queue.shift();
      activeJobs++;
      Promise.resolve()
        .then(() => job())
        .catch(() => {})
        .finally(() => {
          activeJobs--;
          drainQueue();
        });
    }
  }

  return {
    name: 'neigong-data-api-knowledge-chat',
    inject: ['httpRoutes', 'identity', 'neigongAgent'],
    apply(ctx) {
      const reg = (m, p, h) => ctx.effect(() => ctx.httpRoutes.register(m, p, h), `api.kbChat.${m}.${p}`);

      async function resolveKbModels(projectId, kb) {
        const embModel = await ctx.neigongAgent.resolveEmbeddingModel(projectId, kb?.id);
        const visionModel = await ctx.neigongAgent.resolveActiveLlm(projectId);
        return { embModel, visionModel };
      }

      async function executeDocumentPipeline({ projectId, kb, docId, filename, mimeType, buffer, filePath, pagesDir, fallbackPages = null }) {
        const cfg = normalizeChunkConfig(kb?.chunk_config_json || DEFAULT_CHUNK_CONFIG);
        const updateProgress = async (stage, progress, status = 'processing') => {
          await pool.query(
            `UPDATE public.ng_documents SET status=$2, parse_stage=$3, parse_progress=$4, parse_error='', updated_at=NOW() WHERE id=$1`,
            [docId, status, stage, progress],
          );
        };

        try {
          const { embModel, visionModel } = await resolveKbModels(projectId, kb);
          let parsed;
          if (buffer && buffer.length > 0) {
            parsed = await parseDocument({
              buffer,
              filePath,
              pagesDir,
              filename,
              mimeType,
              config: cfg,
              visionModel,
              onProgress: async ({ stage, progress }) => {
                await updateProgress(stage, progress, 'processing');
              },
            });
          } else {
            // Re-index existing document whose original file isn't on disk (e.g. seeded demo docs)
            await updateProgress('chunking', 65, 'processing');
            const pages = Array.isArray(fallbackPages) ? fallbackPages : [];
            const tree = buildPageIndexTree(pages, filename);
            const chunks = chunkPages(pages, cfg);
            parsed = {
              pages,
              tree,
              chunks,
              pageCount: pages.length || 1,
              meta: { parser: 'pages-reindex', rendered_pages: [], scanned_pages: [], ocr_engines: [], chunk_config: cfg, duration_ms: 0 },
            };
          }

          // Optional real Embedding vector generation (non-fatal if no embedding gateway reachable)
          await updateProgress('embedding', 85, 'processing');
          let embResult = { vectors: [], status: 'skipped', reason: '未配置 Embedding 模型' };
          if (embModel && parsed.chunks.length) {
            embResult = await embedTexts(
              parsed.chunks.map((c) => `${c.section_path ? `[${c.section_path}] ` : ''}${c.content}`),
              embModel,
            );
          }

          const finalMeta = {
            ...parsed.meta,
            embedding_status: embResult.status,
            embedding_model: embResult.status === 'ok' ? embResult.model : (embModel?.model_name || ''),
            embedding_dimension: embResult.dimension || 0,
            embedding_reason: embResult.reason || '',
          };

          await pool.query(
            `UPDATE public.ng_documents
             SET page_count=$2, pages_json=$3::jsonb, tree_index_json=$4::jsonb,
                 status='ready', parse_stage='ready', parse_progress=100, parse_error='',
                 parse_meta_json=$5::jsonb, updated_at=NOW()
             WHERE id=$1`,
            [docId, parsed.pageCount, JSON.stringify(parsed.pages), JSON.stringify(parsed.tree), JSON.stringify(finalMeta)],
          );

          await pool.query(`DELETE FROM public.ng_doc_chunks WHERE document_id=$1`, [docId]);
          for (let i = 0; i < parsed.chunks.length; i++) {
            const ch = parsed.chunks[i];
            const vec = embResult.status === 'ok' ? embResult.vectors[i] : null;
            const kw = Array.isArray(ch.keywords) ? ch.keywords.join(' ') : String(ch.keywords || '');
            await pool.query(
              `INSERT INTO public.ng_doc_chunks(
                 id, project_id, kb_id, document_id, page_no, chunk_index, heading,
                 section_path, chunk_type, token_count, content, keywords, embedding_json, embedding_model
               ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14)`,
              [
                randomUUID(),
                projectId,
                kb.id,
                docId,
                ch.page_no,
                ch.chunk_index,
                ch.heading || '',
                ch.section_path || ch.heading || '',
                ch.chunk_type || 'text',
                ch.token_count || estimateTokenCount(ch.content),
                ch.content,
                kw,
                vec ? JSON.stringify(vec) : null,
                vec ? (embResult.model || '') : '',
              ],
            );
          }
          return { parsed, meta: finalMeta };
        } catch (err) {
          await pool.query(
            `UPDATE public.ng_documents SET status='failed', parse_stage='failed', parse_error=$2, updated_at=NOW() WHERE id=$1`,
            [docId, String(err?.message || '解析失败').slice(0, 500)],
          );
          throw err;
        }
      }

      // ---- Knowledge Bases CRUD & Config ----
      reg('GET', '/api/projects/:projectId/knowledge-bases', async (req, res, p) => {
        await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['ask_data'] });
        const { rows } = await pool.query(`
          SELECT k.*,
                 (SELECT count(*)::int FROM public.ng_documents d WHERE d.kb_id = k.id) AS doc_count,
                 (SELECT COALESCE(SUM(d.page_count), 0)::int FROM public.ng_documents d WHERE d.kb_id = k.id) AS total_pages,
                 (SELECT COALESCE(SUM(d.file_size), 0)::bigint FROM public.ng_documents d WHERE d.kb_id = k.id) AS total_bytes,
                 (SELECT MAX(d.created_at) FROM public.ng_documents d WHERE d.kb_id = k.id) AS last_doc_at,
                 (SELECT count(*)::int FROM public.ng_doc_chunks c WHERE c.kb_id = k.id) AS chunk_count
          FROM public.ng_knowledge_bases k WHERE k.project_id=$1 ORDER BY k.created_at ASC
        `, [p.projectId]);
        ok(res, rows.map((r) => ({ ...r, chunk_config_json: normalizeChunkConfig(r.chunk_config_json) })));
      });

      reg('POST', '/api/projects/:projectId/knowledge-bases', async (req, res, p) => {
        const principal = await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['data_manage'] });
        const b = await readJsonBody(req);
        const name = String(b.name || '').trim();
        if (!name) return fail(res, 422, '请输入知识库名称');
        const chunkCfg = normalizeChunkConfig(b.chunk_config_json || {});
        const { rows } = await pool.query(
          `INSERT INTO public.ng_knowledge_bases(id, project_id, name, description, parse_strategy, embedding_model_id, chunk_config_json, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8) RETURNING *`,
          [randomUUID(), p.projectId, name, b.description || '', b.parse_strategy || 'pageindex_hybrid', b.embedding_model_id || null, JSON.stringify(chunkCfg), principal.userId],
        );
        ok(res, { ...rows[0], chunk_config_json: chunkCfg, doc_count: 0, chunk_count: 0, total_pages: 0, total_bytes: 0 }, '知识库已创建');
      });

      reg('PUT', '/api/projects/:projectId/knowledge-bases/:kbId', async (req, res, p) => {
        await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['data_manage'] });
        const b = await readJsonBody(req);
        const curRes = await pool.query(`SELECT * FROM public.ng_knowledge_bases WHERE id=$1 AND project_id=$2`, [p.kbId, p.projectId]);
        if (!curRes.rows.length) return fail(res, 404, '知识库不存在');
        const cur = curRes.rows[0];
        const nextCfg = normalizeChunkConfig({ ...(cur.chunk_config_json || {}), ...(b.chunk_config_json || {}) });
        const { rows } = await pool.query(
          `UPDATE public.ng_knowledge_bases
           SET name=$3, description=$4, parse_strategy=$5, embedding_model_id=$6, chunk_config_json=$7::jsonb, updated_at=NOW()
           WHERE id=$1 AND project_id=$2 RETURNING *`,
          [
            p.kbId,
            p.projectId,
            b.name !== undefined ? String(b.name).trim() || cur.name : cur.name,
            b.description !== undefined ? String(b.description) : cur.description,
            b.parse_strategy || cur.parse_strategy,
            b.embedding_model_id !== undefined ? (b.embedding_model_id || null) : cur.embedding_model_id,
            JSON.stringify(nextCfg),
          ],
        );
        const updatedKb = rows[0];
        let reindexQueued = 0;
        if (b.reindex_all === true) {
          const { rows: docs } = await pool.query(`SELECT * FROM public.ng_documents WHERE kb_id=$1 AND project_id=$2`, [p.kbId, p.projectId]);
          for (const doc of docs) {
            await pool.query(`UPDATE public.ng_documents SET status='processing', parse_stage='queued', parse_progress=5, parse_error='' WHERE id=$1`, [doc.id]);
            const pagesDir = doc.file_path ? join(dirname(doc.file_path), 'pages') : '';
            const buf = doc.file_path && existsSync(doc.file_path) ? readFileSync(doc.file_path) : null;
            reindexQueued++;
            enqueueJob(() =>
              executeDocumentPipeline({
                projectId: p.projectId,
                kb: updatedKb,
                docId: doc.id,
                filename: doc.filename,
                mimeType: doc.mime_type,
                buffer: buf,
                filePath: doc.file_path || '',
                pagesDir,
                fallbackPages: doc.pages_json,
              }),
            );
          }
        }
        ok(res, { ...updatedKb, chunk_config_json: nextCfg, reindex_queued: reindexQueued }, reindexQueued ? `设置已保存，已将 ${reindexQueued} 篇文档加入重建队列` : '知识库设置已保存');
      });

      reg('DELETE', '/api/projects/:projectId/knowledge-bases/:kbId', async (req, res, p) => {
        await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['data_manage'] });
        const { rows: docs } = await pool.query(`SELECT file_path FROM public.ng_documents WHERE kb_id=$1 AND project_id=$2`, [p.kbId, p.projectId]);
        await pool.query(`DELETE FROM public.ng_knowledge_bases WHERE id=$1 AND project_id=$2`, [p.kbId, p.projectId]);
        for (const d of docs) {
          if (d.file_path && existsSync(dirname(d.file_path))) {
            try { rmSync(dirname(d.file_path), { recursive: true, force: true }); } catch {}
          }
        }
        ok(res, null, '知识库已删除');
      });

      // ---- Documents List, Upload (Sync + Async Queue + SHA-256 Dedup), Download & Page Images ----
      reg('GET', '/api/projects/:projectId/knowledge-bases/:kbId/documents', async (req, res, p) => {
        await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['ask_data'] });
        const { rows } = await pool.query(`
          SELECT id, project_id, kb_id, filename, mime_type, file_size, file_hash,
                 (file_path IS NOT NULL AND file_path <> '') AS has_original_file,
                 page_count, tree_index_json, status, parse_stage, parse_progress, parse_error, parse_meta_json,
                 created_at, updated_at,
                 (SELECT count(*)::int FROM public.ng_doc_chunks c WHERE c.document_id = d.id) AS chunk_count
          FROM public.ng_documents d WHERE d.project_id=$1 AND d.kb_id=$2 ORDER BY d.created_at DESC
        `, [p.projectId, p.kbId]);
        ok(res, rows);
      });

      reg('POST', '/api/projects/:projectId/knowledge-bases/:kbId/documents', async (req, res, p, url) => {
        const principal = await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['data_manage'] });
        const kbRes = await pool.query(`SELECT * FROM public.ng_knowledge_bases WHERE id=$1 AND project_id=$2`, [p.kbId, p.projectId]);
        if (!kbRes.rows.length) return fail(res, 404, '知识库不存在');
        const kb = kbRes.rows[0];

        const { filename, mimeType, buffer } = await readDocUpload(req);
        const fileHash = sha256Buffer(buffer);
        const isAsync = url?.searchParams?.get('async') === 'true';
        const replaceDup = url?.searchParams?.get('replace') === 'true';

        // SHA-256 Deduplication inside same KB
        const dupRes = await pool.query(
          `SELECT id, filename, file_path FROM public.ng_documents WHERE kb_id=$1 AND project_id=$2 AND file_hash=$3 LIMIT 1`,
          [p.kbId, p.projectId, fileHash],
        );
        if (dupRes.rows.length) {
          if (!replaceDup) {
            return fail(res, 409, `该文档内容与《${dupRes.rows[0].filename}》完全一致，无需重复上传（如需覆盖请勾选重新导入）`);
          }
          const old = dupRes.rows[0];
          await pool.query(`DELETE FROM public.ng_documents WHERE id=$1`, [old.id]);
          if (old.file_path && existsSync(dirname(old.file_path))) {
            try { rmSync(dirname(old.file_path), { recursive: true, force: true }); } catch {}
          }
        }

        const docId = randomUUID();
        const { filePath, pagesDir } = persistDocumentFile({
          storageDir,
          projectId: p.projectId,
          docId,
          filename,
          buffer,
        });

        await pool.query(
          `INSERT INTO public.ng_documents(
             id, project_id, kb_id, filename, mime_type, file_size, file_path, file_hash,
             page_count, pages_json, tree_index_json, status, parse_stage, parse_progress, parse_error, parse_meta_json, created_by
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,1,'[]'::jsonb,'[]'::jsonb,'processing','queued',5,'','{}'::jsonb,$9)`,
          [docId, p.projectId, p.kbId, filename, mimeType, buffer.length, filePath, fileHash, principal.userId],
        );

        if (isAsync) {
          enqueueJob(() =>
            executeDocumentPipeline({ projectId: p.projectId, kb, docId, filename, mimeType, buffer, filePath, pagesDir }),
          );
          const { rows } = await pool.query(
            `SELECT id, project_id, kb_id, filename, mime_type, file_size, file_hash,
                    (file_path IS NOT NULL AND file_path <> '') AS has_original_file,
                    page_count, tree_index_json, status, parse_stage, parse_progress, parse_error, parse_meta_json, created_at
             FROM public.ng_documents WHERE id=$1`,
            [docId],
          );
          return ok(res, { ...rows[0], chunk_count: 0 }, `文档《${filename}》已进入后台解析队列`, 202);
        }

        // Default synchronous path (clean for CLI / OpenAPI / automated tests)
        const { parsed } = await executeDocumentPipeline({ projectId: p.projectId, kb, docId, filename, mimeType, buffer, filePath, pagesDir });
        const { rows } = await pool.query(
          `SELECT id, project_id, kb_id, filename, mime_type, file_size, file_hash,
                  (file_path IS NOT NULL AND file_path <> '') AS has_original_file,
                  page_count, tree_index_json, status, parse_stage, parse_progress, parse_error, parse_meta_json, created_at
           FROM public.ng_documents WHERE id=$1`,
          [docId],
        );
        ok(res, { ...rows[0], chunk_count: parsed.chunks.length }, `文档《${filename}》解析完成（${parsed.pageCount} 页 / ${parsed.chunks.length} 分段）`);
      });

      reg('GET', '/api/projects/:projectId/documents/:docId', async (req, res, p) => {
        await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['ask_data'] });
        const { rows } = await pool.query(
          `SELECT *, (file_path IS NOT NULL AND file_path <> '') AS has_original_file FROM public.ng_documents WHERE id=$1 AND project_id=$2`,
          [p.docId, p.projectId],
        );
        if (!rows.length) return fail(res, 404, '文档不存在');
        const { file_path: _fp, ...safe } = rows[0];
        ok(res, safe);
      });

      reg('GET', '/api/projects/:projectId/documents/:docId/download', async (req, res, p, url) => {
        await ctx.identity.authorizeRequest(headersWithQueryToken(req, url), p.projectId, { permissions: ['ask_data'] });
        const { rows } = await pool.query(`SELECT filename, mime_type, file_path FROM public.ng_documents WHERE id=$1 AND project_id=$2`, [p.docId, p.projectId]);
        if (!rows.length) return fail(res, 404, '文档不存在');
        const doc = rows[0];
        if (!doc.file_path || !existsSync(doc.file_path)) return fail(res, 404, '该文档未保存原始文件（可能为系统内置示例文档）');
        const encoded = encodeURIComponent(doc.filename || 'document');
        res.writeHead(200, {
          'content-type': doc.mime_type || 'application/octet-stream',
          'content-disposition': `attachment; filename*=UTF-8''${encoded}`,
        });
        createReadStream(doc.file_path).pipe(res);
      });

      reg('GET', '/api/projects/:projectId/documents/:docId/pages/:pageNo/image', async (req, res, p, url) => {
        await ctx.identity.authorizeRequest(headersWithQueryToken(req, url), p.projectId, { permissions: ['ask_data'] });
        const { rows } = await pool.query(`SELECT file_path FROM public.ng_documents WHERE id=$1 AND project_id=$2`, [p.docId, p.projectId]);
        if (!rows.length || !rows[0].file_path) return fail(res, 404, '原件页面图像不存在');
        const pageNum = Math.max(1, Number(p.pageNo || 1));
        const imgPath = join(dirname(rows[0].file_path), 'pages', `page-${pageNum}.png`);
        if (!existsSync(imgPath)) return fail(res, 404, '当前页未生成原件预览图');
        res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'private, max-age=600' });
        createReadStream(imgPath).pipe(res);
      });

      // ---- Chunks Read / Create / Edit / Delete ----
      reg('GET', '/api/projects/:projectId/documents/:docId/chunks', async (req, res, p) => {
        await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['ask_data'] });
        const { rows } = await pool.query(
          `SELECT id, document_id, kb_id, page_no, chunk_index, heading, section_path, chunk_type,
                  token_count, content, keywords, (embedding_json IS NOT NULL) AS has_embedding, embedding_model, created_at
           FROM public.ng_doc_chunks WHERE document_id=$1 AND project_id=$2 ORDER BY page_no ASC, chunk_index ASC`,
          [p.docId, p.projectId],
        );
        ok(res, rows);
      });

      reg('POST', '/api/projects/:projectId/documents/:docId/chunks', async (req, res, p) => {
        await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['data_manage'] });
        const b = await readJsonBody(req);
        const content = String(b.content || '').trim();
        if (!content) return fail(res, 422, '请输入分段正文内容');
        const { rows: dRows } = await pool.query(`SELECT id, kb_id FROM public.ng_documents WHERE id=$1 AND project_id=$2`, [p.docId, p.projectId]);
        if (!dRows.length) return fail(res, 404, '文档不存在');
        const doc = dRows[0];
        const pageNo = Math.max(1, Number(b.page_no || 1));
        const maxRes = await pool.query(`SELECT COALESCE(MAX(chunk_index), -1)::int AS mx FROM public.ng_doc_chunks WHERE document_id=$1`, [doc.id]);
        const nextIdx = (maxRes.rows[0]?.mx ?? -1) + 1;
        const heading = String(b.heading || `第 ${pageNo} 页手动补充`).trim();
        const sectionPath = String(b.section_path || heading).trim();
        const chunkType = ['text', 'table', 'heading'].includes(b.chunk_type) ? b.chunk_type : 'text';
        const keywords = String(b.keywords || '').trim() || extractKeywords(`${sectionPath} ${content}`);
        const tokenCount = estimateTokenCount(content);

        let vec = null;
        let embModelName = '';
        const embModel = await ctx.neigongAgent.resolveEmbeddingModel(p.projectId, doc.kb_id);
        if (embModel) {
          const er = await embedTexts([`${sectionPath} ${content}`], embModel);
          if (er.status === 'ok' && er.vectors[0]) {
            vec = er.vectors[0];
            embModelName = er.model || '';
          }
        }

        const { rows } = await pool.query(
          `INSERT INTO public.ng_doc_chunks(
             id, project_id, kb_id, document_id, page_no, chunk_index, heading, section_path,
             chunk_type, token_count, content, keywords, embedding_json, embedding_model
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14)
           RETURNING id, document_id, kb_id, page_no, chunk_index, heading, section_path, chunk_type, token_count, content, keywords, (embedding_json IS NOT NULL) AS has_embedding, embedding_model, created_at`,
          [randomUUID(), p.projectId, doc.kb_id, doc.id, pageNo, nextIdx, heading, sectionPath, chunkType, tokenCount, content, keywords, vec ? JSON.stringify(vec) : null, embModelName],
        );
        ok(res, rows[0], '已新增检索分段', 201);
      });

      reg('PUT', '/api/projects/:projectId/chunks/:chunkId', async (req, res, p) => {
        await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['data_manage'] });
        const b = await readJsonBody(req);
        const curRes = await pool.query(`SELECT * FROM public.ng_doc_chunks WHERE id=$1 AND project_id=$2`, [p.chunkId, p.projectId]);
        if (!curRes.rows.length) return fail(res, 404, '分块不存在');
        const cur = curRes.rows[0];
        const nextHeading = b.heading !== undefined ? String(b.heading) : cur.heading;
        const nextContent = b.content !== undefined ? String(b.content) : cur.content;
        const nextKeywords = b.keywords !== undefined ? String(b.keywords) : cur.keywords;
        const nextTokens = estimateTokenCount(nextContent);
        const { rows } = await pool.query(
          `UPDATE public.ng_doc_chunks
           SET heading=$3, content=$4, keywords=$5, token_count=$6
           WHERE id=$1 AND project_id=$2
           RETURNING id, document_id, kb_id, page_no, chunk_index, heading, section_path, chunk_type, token_count, content, keywords, (embedding_json IS NOT NULL) AS has_embedding, embedding_model, created_at`,
          [p.chunkId, p.projectId, nextHeading, nextContent, nextKeywords, nextTokens],
        );
        ok(res, rows[0], '分段内容已更新');
      });

      reg('DELETE', '/api/projects/:projectId/chunks/:chunkId', async (req, res, p) => {
        await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['data_manage'] });
        await pool.query(`DELETE FROM public.ng_doc_chunks WHERE id=$1 AND project_id=$2`, [p.chunkId, p.projectId]);
        ok(res, null, '分段已删除');
      });

      reg('POST', '/api/projects/:projectId/documents/:docId/reindex', async (req, res, p, url) => {
        await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['data_manage'] });
        const { rows: dRows } = await pool.query(`SELECT * FROM public.ng_documents WHERE id=$1 AND project_id=$2`, [p.docId, p.projectId]);
        if (!dRows.length) return fail(res, 404, '文档不存在');
        const doc = dRows[0];
        const kbRes = await pool.query(`SELECT * FROM public.ng_knowledge_bases WHERE id=$1`, [doc.kb_id]);
        const kb = kbRes.rows[0];
        const pagesDir = doc.file_path ? join(dirname(doc.file_path), 'pages') : '';
        const buf = doc.file_path && existsSync(doc.file_path) ? readFileSync(doc.file_path) : null;
        const isAsync = url?.searchParams?.get('async') === 'true';

        if (isAsync) {
          await pool.query(`UPDATE public.ng_documents SET status='processing', parse_stage='queued', parse_progress=5, parse_error='' WHERE id=$1`, [doc.id]);
          enqueueJob(() =>
            executeDocumentPipeline({
              projectId: p.projectId,
              kb,
              docId: doc.id,
              filename: doc.filename,
              mimeType: doc.mime_type,
              buffer: buf,
              filePath: doc.file_path || '',
              pagesDir,
              fallbackPages: doc.pages_json,
            }),
          );
          return ok(res, { doc_id: doc.id, status: 'processing', parse_stage: 'queued' }, '已加入后台重新解析队列', 202);
        }

        const { parsed, meta } = await executeDocumentPipeline({
          projectId: p.projectId,
          kb,
          docId: doc.id,
          filename: doc.filename,
          mimeType: doc.mime_type,
          buffer: buf,
          filePath: doc.file_path || '',
          pagesDir,
          fallbackPages: doc.pages_json,
        });
        ok(res, { doc_id: doc.id, page_count: parsed.pageCount, chunk_count: parsed.chunks.length, tree_index_json: parsed.tree, parse_meta_json: meta }, '文档索引与分段已重建');
      });

      reg('DELETE', '/api/projects/:projectId/documents/:docId', async (req, res, p) => {
        await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['data_manage'] });
        const { rows } = await pool.query(`DELETE FROM public.ng_documents WHERE id=$1 AND project_id=$2 RETURNING file_path`, [p.docId, p.projectId]);
        const fp = rows[0]?.file_path;
        if (fp && existsSync(dirname(fp))) {
          try { rmSync(dirname(fp), { recursive: true, force: true }); } catch {}
        }
        ok(res, null, '文档已删除');
      });

      reg('POST', '/api/projects/:projectId/knowledge-bases/:kbId/retrieve', async (req, res, p) => {
        await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['ask_data'] });
        const b = await readJsonBody(req);
        const query = String(b.query || '').trim();
        const topK = Math.min(20, Math.max(1, Number(b.top_k || 6)));
        const mode = ['pageindex_hybrid', 'tree_only', 'chunk_only'].includes(b.mode) ? b.mode : 'pageindex_hybrid';

        const tree = mode === 'chunk_only'
          ? { documents_scanned: 0, matched_nodes: [] }
          : await ctx.neigongAgent.toolPageIndexTree({ project_id: p.projectId, kb_id: p.kbId, query });

        const treeHits = (tree.matched_nodes || []).filter((n) => n.score > 0).slice(0, topK);
        const chunks = mode === 'tree_only'
          ? { total_candidates: 0, used_vector: false, hits: [] }
          : await ctx.neigongAgent.toolSearchDocChunks({
            project_id: p.projectId,
            kb_id: p.kbId,
            query,
            tree_hits: treeHits,
            mode,
            top_k: topK,
          });

        const chunkHits = (chunks.hits || []).slice(0, topK).map((h) => ({
          ...h,
          score: Number(Number(h.score || 0).toFixed(2)),
        }));
        ok(res, {
          mode,
          used_vector: Boolean(chunks.used_vector),
          documents_scanned: tree.documents_scanned || 0,
          total_candidates: chunks.total_candidates || 0,
          tree_hits: treeHits,
          hits: chunkHits,
          tree,
          chunks,
        });
      });

      // ---- Chat Sessions & Ask Studio ----
      reg('GET', '/api/projects/:projectId/sessions', async (req, res, p) => {
        const principal = await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['ask_data'] });
        const { rows } = await pool.query(
          `SELECT * FROM public.ng_sessions WHERE project_id=$1 AND user_id=$2 ORDER BY updated_at DESC LIMIT 60`,
          [p.projectId, principal.userId],
        );
        ok(res, rows);
      });

      reg('PATCH', '/api/projects/:projectId/sessions/:sessionId', async (req, res, p) => {
        const principal = await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['ask_data'] });
        const b = await readJsonBody(req);
        const title = String(b.title || '').trim().slice(0, 120);
        const { rows } = await pool.query(
          `UPDATE public.ng_sessions SET title=$3, updated_at=NOW() WHERE id=$1 AND project_id=$2 AND user_id=$4 RETURNING *`,
          [p.sessionId, p.projectId, title || '新对话', principal.userId],
        );
        ok(res, rows[0]);
      });

      reg('DELETE', '/api/projects/:projectId/sessions/:sessionId', async (req, res, p) => {
        const principal = await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['ask_data'] });
        await pool.query(`DELETE FROM public.ng_sessions WHERE id=$1 AND project_id=$2 AND user_id=$3`, [p.sessionId, p.projectId, principal.userId]);
        ok(res, null, '会话已删除');
      });

      reg('GET', '/api/projects/:projectId/sessions/:sessionId/messages', async (req, res, p) => {
        const principal = await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['ask_data'] });
        const { rows: sRows } = await pool.query(
          `SELECT * FROM public.ng_sessions WHERE id=$1 AND project_id=$2 AND (user_id=$3 OR $4::boolean)`,
          [p.sessionId, p.projectId, principal.userId, principal.user.isAdmin],
        );
        if (!sRows.length) return fail(res, 404, '会话不存在');
        const { rows } = await pool.query(`SELECT * FROM public.ng_messages WHERE session_id=$1 ORDER BY created_at ASC`, [p.sessionId]);
        ok(res, { session: sRows[0], messages: rows });
      });

      // Standard synchronous Ask endpoint (preserved for API & tests)
      reg('POST', '/api/projects/:projectId/ask', async (req, res, p) => {
        const principal = await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['ask_data'] });
        const b = await readJsonBody(req);
        const question = String(b.question || '').trim();
        const mode = ['auto', 'ask_doc', 'ask_data'].includes(b.mode) ? b.mode : 'auto';
        if (!question) return fail(res, 422, '请输入提问内容');

        let sessionId = b.session_id || '';
        if (!sessionId) {
          sessionId = randomUUID();
          await pool.query(
            `INSERT INTO public.ng_sessions(id, project_id, user_id, mode, title, target_id) VALUES ($1,$2,$3,$4,$5,$6)`,
            [sessionId, p.projectId, principal.userId, mode, question.slice(0, 48), b.target_id || ''],
          );
        } else {
          await pool.query(`UPDATE public.ng_sessions SET updated_at=NOW() WHERE id=$1`, [sessionId]);
        }

        const userMsgId = randomUUID();
        await pool.query(
          `INSERT INTO public.ng_messages(id, session_id, project_id, role, content) VALUES ($1,$2,$3,'user',$4)`,
          [userMsgId, sessionId, p.projectId, question],
        );

        const answer = mode === 'ask_doc'
          ? await ctx.neigongAgent.askDoc({ projectId: p.projectId, userId: principal.userId, sessionId, question, kbId: b.kb_id || b.target_id || null })
          : mode === 'ask_data'
            ? await ctx.neigongAgent.askData({ projectId: p.projectId, userId: principal.userId, sessionId, question, datasourceId: b.datasource_id || b.target_id || null })
            : await ctx.neigongAgent.askHybrid({ projectId: p.projectId, userId: principal.userId, sessionId, question, datasourceId: b.datasource_id || null, kbId: b.kb_id || null });

        const asstId = randomUUID();
        const { rows } = await pool.query(
          `INSERT INTO public.ng_messages(id, session_id, project_id, role, content, sql_query, result_json, chart_json, citations_json, trace_json)
           VALUES ($1,$2,$3,'assistant',$4,$5,$6::jsonb,$7::jsonb,$8::jsonb,$9::jsonb) RETURNING *`,
          [asstId, sessionId, p.projectId, answer.content, answer.sql_query || '', answer.result ? JSON.stringify(answer.result) : null, answer.chart ? JSON.stringify(answer.chart) : null, JSON.stringify(answer.citations || []), JSON.stringify(answer.trace || [])],
        );
        ok(res, { session_id: sessionId, message: { ...rows[0], followups: answer.followups || [] } });
      });

      // Real SSE Streaming Ask Endpoint (Live Tool Steps + Token Streaming + Artifacts + Followups)
      reg('POST', '/api/projects/:projectId/ask/stream', async (req, res, p) => {
        const principal = await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['ask_data'] });
        const b = await readJsonBody(req);
        const question = String(b.question || '').trim();
        const mode = ['auto', 'ask_doc', 'ask_data'].includes(b.mode) ? b.mode : 'auto';
        if (!question) return fail(res, 422, '请输入提问内容');

        let sessionId = b.session_id || '';
        const sessionTitle = question.slice(0, 48);
        if (!sessionId) {
          sessionId = randomUUID();
          await pool.query(
            `INSERT INTO public.ng_sessions(id, project_id, user_id, mode, title, target_id) VALUES ($1,$2,$3,$4,$5,$6)`,
            [sessionId, p.projectId, principal.userId, mode, sessionTitle, b.target_id || ''],
          );
        } else {
          await pool.query(`UPDATE public.ng_sessions SET updated_at=NOW() WHERE id=$1`, [sessionId]);
        }

        await pool.query(
          `INSERT INTO public.ng_messages(id, session_id, project_id, role, content) VALUES ($1,$2,$3,'user',$4)`,
          [randomUUID(), sessionId, p.projectId, question],
        );

        res.writeHead(200, {
          'content-type': 'text/event-stream; charset=utf-8',
          'cache-control': 'no-cache, no-transform',
          connection: 'keep-alive',
          'x-accel-buffering': 'no',
        });

        sendSse(res, 'session', { session_id: sessionId, title: sessionTitle, mode });

        let aborted = false;
        req.on('close', () => { aborted = true; });

        try {
          const onStep = (stepObj) => {
            if (!aborted) sendSse(res, 'step', stepObj);
          };
          const onDelta = (token) => {
            if (!aborted && token) sendSse(res, 'delta', { text: token });
          };
          const answer = mode === 'ask_doc'
            ? await ctx.neigongAgent.askDoc({ projectId: p.projectId, userId: principal.userId, sessionId, question, kbId: b.kb_id || b.target_id || null, onStep, onDelta })
            : mode === 'ask_data'
              ? await ctx.neigongAgent.askData({ projectId: p.projectId, userId: principal.userId, sessionId, question, datasourceId: b.datasource_id || b.target_id || null, onStep, onDelta })
              : await ctx.neigongAgent.askHybrid({ projectId: p.projectId, userId: principal.userId, sessionId, question, datasourceId: b.datasource_id || null, kbId: b.kb_id || null, onStep, onDelta });

          // Only stream chunks locally if upstream LLM didn't already live-stream token-by-token
          if (!answer.streamed) {
            const text = String(answer.content || '');
            const chunkSize = 20;
            for (let i = 0; i < text.length; i += chunkSize) {
              if (aborted) break;
              sendSse(res, 'delta', { text: text.slice(i, i + chunkSize) });
              await new Promise((r) => setTimeout(r, 10));
            }
          }

          if (!aborted) {
            sendSse(res, 'artifact', {
              sql_query: answer.sql_query || '',
              result_json: answer.result || null,
              chart_json: answer.chart || null,
              citations_json: answer.citations || [],
              followups: answer.followups || [],
            });
          }

          const asstId = randomUUID();
          const { rows } = await pool.query(
            `INSERT INTO public.ng_messages(id, session_id, project_id, role, content, sql_query, result_json, chart_json, citations_json, trace_json)
             VALUES ($1,$2,$3,'assistant',$4,$5,$6::jsonb,$7::jsonb,$8::jsonb,$9::jsonb) RETURNING *`,
            [asstId, sessionId, p.projectId, answer.content, answer.sql_query || '', answer.result ? JSON.stringify(answer.result) : null, answer.chart ? JSON.stringify(answer.chart) : null, JSON.stringify(answer.citations || []), JSON.stringify(answer.trace || [])],
          );

          if (!aborted) {
            sendSse(res, 'done', { session_id: sessionId, message: { ...rows[0], followups: answer.followups || [] } });
          }
        } catch (err) {
          if (!aborted) sendSse(res, 'error', { message: err?.message || '流式推理异常' });
        } finally {
          if (!res.writableEnded) res.end();
        }
      });

      // Inline SQL Edit & Re-Run directly inside Chat
      reg('POST', '/api/projects/:projectId/messages/:messageId/rerun-sql', async (req, res, p) => {
        await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['ask_data'] });
        const b = await readJsonBody(req);
        const sql = String(b.sql || '').trim();
        if (!sql) return fail(res, 422, '请输入只读 SQL 语句');

        const { rows: mRows } = await pool.query(
          `SELECT m.*, s.target_id FROM public.ng_messages m JOIN public.ng_sessions s ON s.id = m.session_id WHERE m.id=$1 AND m.project_id=$2`,
          [p.messageId, p.projectId],
        );
        if (!mRows.length) return fail(res, 404, '消息不存在');
        const msg = mRows[0];

        const dsId = b.datasource_id || msg.target_id;
        const dsRes = dsId
          ? await pool.query(`SELECT * FROM public.ng_datasources WHERE id=$1 AND project_id=$2`, [dsId, p.projectId])
          : await pool.query(`SELECT * FROM public.ng_datasources WHERE project_id=$1 ORDER BY created_at ASC LIMIT 1`, [p.projectId]);
        if (!dsRes.rows.length) return fail(res, 400, '未找到关联数据源');

        const rawResult = await runReadOnlyQuery(dsRes.rows[0], sql, { maxRows: 500 });
        const maskMap = await loadDatasourceMaskRules(pool, p.projectId, dsRes.rows[0].id);
        const masked = applyColumnMasking(rawResult.rows, maskMap);
        const result = { ...rawResult, rows: masked.rows, masked_columns: masked.masked_columns };
        const chart = inferChartSpec(result.columns, result.rows);
        const rowCount = result.rows?.length ?? result.row_count ?? 0;
        const nextTrace = [
          ...(Array.isArray(msg.trace_json) ? msg.trace_json : []),
          { step: (msg.trace_json?.length || 0) + 1, tool: 'user_sql_rerun', duration_ms: result.duration_ms, summary: `手动微调 SQL 并重跑成功，返回 ${rowCount} 行` },
        ];
        const { rows: updated } = await pool.query(
          `UPDATE public.ng_messages SET sql_query=$3, result_json=$4::jsonb, chart_json=$5::jsonb, trace_json=$6::jsonb WHERE id=$1 AND project_id=$2 RETURNING *`,
          [p.messageId, p.projectId, sql, JSON.stringify(result), chart ? JSON.stringify(chart) : null, JSON.stringify(nextTrace)],
        );
        ok(res, updated[0], 'SQL 已重跑并更新结果');
      });

      // ---- Feedback Tuning Flywheel & Promote to SQL Example ----
      reg('POST', '/api/projects/:projectId/messages/:messageId/feedback', async (req, res, p) => {
        await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['ask_data'] });
        const b = await readJsonBody(req);
        const fb = ['like', 'dislike'].includes(b.feedback) ? b.feedback : null;
        const { rows } = await pool.query(
          `UPDATE public.ng_messages SET feedback=$3, feedback_note=$4 WHERE id=$1 AND project_id=$2 RETURNING *`,
          [p.messageId, p.projectId, fb, String(b.note || '')],
        );
        ok(res, rows[0], '反馈已提交');
      });

      reg('POST', '/api/projects/:projectId/messages/:messageId/resolve-feedback', async (req, res, p) => {
        await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['data_manage'] });
        const { rows: cur } = await pool.query(`SELECT feedback_note FROM public.ng_messages WHERE id=$1 AND project_id=$2`, [p.messageId, p.projectId]);
        if (!cur.length) return fail(res, 404, '记录不存在');
        const raw = String(cur[0].feedback_note || '');
        const isResolved = raw.startsWith('[resolved]');
        const nextNote = isResolved ? raw.replace(/^\[resolved\]\s*/, '') : `[resolved] ${raw}`.trim();
        const { rows } = await pool.query(
          `UPDATE public.ng_messages SET feedback_note=$3 WHERE id=$1 AND project_id=$2 RETURNING *`,
          [p.messageId, p.projectId, nextNote],
        );
        ok(res, { ...rows[0], resolved: !isResolved }, !isResolved ? '已标记闭环处理' : '已重新打开');
      });

      reg('GET', '/api/projects/:projectId/feedbacks', async (req, res, p) => {
        await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['data_manage'] });
        const { rows } = await pool.query(`
          SELECT m.id, m.session_id, s.title AS session_title, s.mode, s.target_id, u.username, m.content, m.sql_query, m.feedback, m.feedback_note, m.created_at,
                 (SELECT pm.content FROM public.ng_messages pm
                  WHERE pm.session_id = m.session_id AND pm.role = 'user' AND pm.created_at <= m.created_at
                  ORDER BY pm.created_at DESC LIMIT 1) AS question
          FROM public.ng_messages m
          JOIN public.ng_sessions s ON s.id = m.session_id
          JOIN public.ng_users u ON u.id = s.user_id
          WHERE m.project_id = $1 AND m.feedback IS NOT NULL
          ORDER BY m.created_at DESC LIMIT 100
        `, [p.projectId]);
        const enriched = rows.map((r) => ({
          ...r,
          resolved: String(r.feedback_note || '').startsWith('[resolved]'),
          clean_note: String(r.feedback_note || '').replace(/^\[resolved\]\s*/, ''),
        }));
        ok(res, enriched);
      });

      reg('POST', '/api/projects/:projectId/messages/:messageId/promote-example', async (req, res, p) => {
        const principal = await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['data_manage'] });
        const b = await readJsonBody(req).catch(() => ({}));
        const { rows: mRows } = await pool.query(
          `SELECT m.*, s.target_id FROM public.ng_messages m JOIN public.ng_sessions s ON s.id = m.session_id WHERE m.id=$1 AND m.project_id=$2`,
          [p.messageId, p.projectId],
        );
        if (!mRows.length) return fail(res, 404, '消息记录不存在');
        const msg = mRows[0];
        const rawSql = String(b.sql_query ?? msg.sql_query ?? '').trim();
        if (!rawSql) return fail(res, 400, '该消息不包含可沉淀的 SQL，请补充纠偏后的只读 SQL');
        const safeSql = assertReadOnlySql(rawSql);
        const { rows: prevRows } = await pool.query(
          `SELECT content FROM public.ng_messages WHERE session_id=$1 AND role='user' AND created_at <= $2 ORDER BY created_at DESC LIMIT 1`,
          [msg.session_id, msg.created_at],
        );
        const question = String(b.question || prevRows[0]?.content || '问答沉淀样例').trim();
        const explanation = String(
          b.explanation || (b.sql_query && b.sql_query !== msg.sql_query
            ? '由人工纠偏后从反馈飞轮沉淀至 Vanna SQL 样例库'
            : '由智能问答/反馈闭环一键沉淀至 Vanna SQL 样例库'),
        ).trim();
        const tags = Array.isArray(b.tags)
          ? b.tags.map((t) => String(t || '').trim()).filter(Boolean)
          : ['feedback_flywheel'];
        const { rows } = await pool.query(
          `INSERT INTO public.ng_sql_examples(id, project_id, datasource_id, question, sql_query, explanation, tags_json, source, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,'chat',$8) RETURNING *`,
          [randomUUID(), p.projectId, b.datasource_id || msg.target_id || null, question, safeSql, explanation, JSON.stringify(tags), principal.userId],
        );
        // Automatically mark feedback resolved in the flywheel
        const rawNote = String(msg.feedback_note || '');
        const resolvedNote = rawNote.startsWith('[resolved]')
          ? rawNote
          : `[resolved] ${rawNote || '已沉淀为 SQL 样例'}`.trim();
        await pool.query(
          `UPDATE public.ng_messages SET feedback_note=$3 WHERE id=$1 AND project_id=$2`,
          [p.messageId, p.projectId, resolvedNote],
        );
        ok(res, { ...rows[0], resolved: true }, '已沉淀至 SQL 样例库并自动标记反馈闭环');
      });

      reg('POST', '/api/projects/:projectId/messages/:messageId/promote-memory', async (req, res, p) => {
        const principal = await ctx.identity.authorizeRequest(req.headers, p.projectId, { permissions: ['data_manage'] });
        const b = await readJsonBody(req).catch(() => ({}));
        const { rows: mRows } = await pool.query(
          `SELECT id, feedback_note FROM public.ng_messages WHERE id=$1 AND project_id=$2`,
          [p.messageId, p.projectId],
        );
        if (!mRows.length) return fail(res, 404, '消息记录不存在');
        const phrase = String(b.phrase || '').trim();
        const canonicalValue = String(b.canonical_value || '').trim();
        if (!phrase || !canonicalValue) {
          return fail(res, 422, '请填写业务口语词（phrase）与规范口径（canonical_value）');
        }
        const { rows } = await pool.query(
          `INSERT INTO public.ng_memories(id, project_id, phrase, canonical_value, target_table, target_column, notes, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
          [
            randomUUID(),
            p.projectId,
            phrase,
            canonicalValue,
            String(b.target_table || '').trim(),
            String(b.target_column || '').trim(),
            String(b.notes || '由问答反馈飞轮沉淀的口径消歧规则').trim(),
            principal.userId,
          ],
        );
        const rawNote = String(mRows[0].feedback_note || '');
        const resolvedNote = rawNote.startsWith('[resolved]')
          ? rawNote
          : `[resolved] ${rawNote || `已沉淀业务记忆「${phrase} → ${canonicalValue}」`}`.trim();
        await pool.query(
          `UPDATE public.ng_messages SET feedback_note=$3 WHERE id=$1 AND project_id=$2`,
          [p.messageId, p.projectId, resolvedNote],
        );
        ok(res, { ...rows[0], resolved: true }, '已沉淀为业务消歧记忆并自动标记反馈闭环');
      });
    },
  };
}
