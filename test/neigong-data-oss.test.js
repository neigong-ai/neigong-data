import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createSign, generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Pool } from 'pg';
import XLSX from 'xlsx';
import { CORE_TABLES, createHost } from '../src/index.js';
import { seedDemoData } from '../scripts/seed-demo.js';

const PG_BIN = '/opt/homebrew/opt/postgresql@16/bin';
const PG_PORT = process.env.NEIGONG_PG_PORT || '55439';
const PG_USER = 'neigong';

function runPg(bin, args) {
  return execFileSync(join(PG_BIN, bin), ['-h', '127.0.0.1', '-p', PG_PORT, '-U', PG_USER, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

test('NeiGong-Data Clean-Room Open-Source Platform: 20-Table Schema + DSH Tools + MDL/Vanna + PageIndex RAG + OpenAPI + Admin Insights', async () => {
  const dbName = `ng_oss_base_test_${Date.now()}`;
  const storageDir = mkdtempSync(join(tmpdir(), 'ng-oss-storage-'));
  runPg('createdb', [dbName]);
  const dbUrl = `postgresql://${PG_USER}@127.0.0.1:${PG_PORT}/${dbName}`;
  const pool = new Pool({ connectionString: dbUrl });

  let host;
  try {
    await seedDemoData(dbUrl);

    // 1. Verify exactly 20 clean-room ng_* tables
    const tblRes = await pool.query(`SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename LIKE 'ng_%'`);
    assert.equal(tblRes.rows.length, CORE_TABLES.length);
    assert.equal(CORE_TABLES.length, 20);

    host = await createHost({
      host: '127.0.0.1',
      port: 0,
      databaseUrl: dbUrl,
      storageDir,
      loadEnvExtensions: false,
    });
    const origin = host.url;

    // 2. Verify DSH kernel tools registered natively on @deepseek-ai/dsh-tools
    const dshTools = [...host.ctx.get('tools').definitions()].map((t) => t.name);
    for (const expected of ['ng_search_schema', 'ng_search_semantic_assets', 'ng_run_readonly_sql', 'ng_pageindex_tree', 'ng_read_doc_pages', 'ng_search_doc_chunks']) {
      assert.ok(dshTools.includes(expected), `Missing native DSH tool: ${expected}`);
    }

    // 3. Health + Auth Login (Admin + Viewer)
    const health = await (await fetch(`${origin}/health`)).json();
    assert.equal(health.success, true);
    assert.equal(health.data.dsh_kernel.tools, true);

    const login = async (username, password) => {
      const r = await fetch(`${origin}/api/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
      assert.equal(r.status, 200);
      return (await r.json()).data.access_token;
    };
    const adminToken = await login('admin', 'Admin@NeiGong2026!');
    const viewerToken = await login('viewer', 'Viewer@NeiGong2026!');
    const adminHeaders = { 'content-type': 'application/json', authorization: `Bearer ${adminToken}` };
    const viewerHeaders = { 'content-type': 'application/json', authorization: `Bearer ${viewerToken}` };

    const projects = (await (await fetch(`${origin}/api/projects`, { headers: adminHeaders })).json()).data;
    assert.equal(projects.length, 1);
    const pid = projects[0].id;

    // 4. 3-Role RBAC + Admin 1-step Create User & Atomic Join (No invite links)
    const viewerCreateDs = await fetch(`${origin}/api/projects/${pid}/datasources`, {
      method: 'POST',
      headers: viewerHeaders,
      body: JSON.stringify({ name: 'forbidden', db_type: 'sqlite', file_path: '/tmp/a.db' }),
    });
    assert.equal(viewerCreateDs.status, 403);

    const createdUser = await (await fetch(`${origin}/api/admin/users`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        username: 'ops_member',
        full_name: '运维测试成员',
        password: 'OpsMember@2026!',
        project_id: pid,
        project_role: 'maintainer',
      }),
    })).json();
    assert.equal(createdUser.success, true);
    const members = (await (await fetch(`${origin}/api/projects/${pid}/members`, { headers: adminHeaders })).json()).data;
    assert.ok(members.some((m) => m.username === 'ops_member' && m.role === 'maintainer'));

    // 5. CSV Upload -> Auto SQLite Datasource + Read-Only SQL Guard
    const csvFd = new FormData();
    csvFd.append('name', '季度KPI导入表');
    csvFd.append('file', new Blob(['dept,target,actual\n研发,100,112\n销售,200,215\n'], { type: 'text/csv' }), 'kpi.csv');
    const csvRes = await (await fetch(`${origin}/api/projects/${pid}/datasources/upload`, {
      method: 'POST',
      headers: { authorization: `Bearer ${adminToken}` },
      body: csvFd,
    })).json();
    assert.equal(csvRes.success, true);
    assert.equal(csvRes.data.db_type, 'sqlite');
    assert.ok(csvRes.data.table_count >= 1);

    const writeGuard = await fetch(`${origin}/api/projects/${pid}/datasources/ds_enterprise_pg/query`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ sql: 'DROP TABLE demo_biz.sales_orders;' }),
    });
    assert.equal(writeGuard.status >= 400, true);

    // 5b. Live 10-row table preview & AI visibility toggle
    const tblPreview = await (await fetch(`${origin}/api/projects/${pid}/tables/tbl_sales_orders/preview`, { headers: adminHeaders })).json();
    assert.equal(tblPreview.success, true);
    assert.ok(tblPreview.data.rows.length > 0 && tblPreview.data.rows.length <= 10);

    const hideRes = await (await fetch(`${origin}/api/projects/${pid}/tables/tbl_sales_orders`, {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({ is_enabled: false }),
    })).json();
    assert.equal(hideRes.data.is_enabled, false);
    await fetch(`${origin}/api/projects/${pid}/tables/tbl_sales_orders`, {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({ is_enabled: true }),
    });

    // 6. MDL Metric Online Verify + Benchmarks Batch Run
    const verifyRes = await (await fetch(`${origin}/api/projects/${pid}/metrics/met_confirmed_rev/verify`, {
      method: 'POST',
      headers: adminHeaders,
      body: '{}',
    })).json();
    assert.equal(verifyRes.success, true);
    assert.equal(verifyRes.data.rows.length, 4);

    const benchRes = await (await fetch(`${origin}/api/projects/${pid}/benchmarks/run`, {
      method: 'POST',
      headers: adminHeaders,
      body: '{}',
    })).json();
    assert.equal(benchRes.success, true);
    assert.equal(benchRes.data.total, 3);
    assert.ok(benchRes.data.passed >= 2);

    // 7. Ask-Data (SQL + Chart + Trace + Promote to Vanna Example)
    const askData = await (await fetch(`${origin}/api/projects/${pid}/ask`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ mode: 'ask_data', target_id: 'ds_enterprise_pg', question: '2026年各月份的营收趋势如何？' }),
    })).json();
    assert.equal(askData.success, true);
    assert.ok(askData.data.message.result_json.rows.length >= 6);
    assert.equal(askData.data.message.chart_json.type, 'line');
    assert.ok(askData.data.message.trace_json.length >= 2);

    const promo = await (await fetch(`${origin}/api/projects/${pid}/messages/${askData.data.message.id}/promote-example`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ datasource_id: 'ds_enterprise_pg' }),
    })).json();
    assert.equal(promo.success, true);

    // 7b. Pillar 1: SSE Streaming Ask + Multi-turn Follow-up + Inline SQL Re-run + Feedback Resolve
    const streamRes = await fetch(`${origin}/api/projects/${pid}/ask/stream`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ mode: 'ask_data', target_id: 'ds_enterprise_pg', question: '各大区已确认营收和毛利排名是多少？' }),
    });
    assert.equal(streamRes.status, 200);
    assert.match(streamRes.headers.get('content-type') || '', /text\/event-stream/);
    const sseText = await streamRes.text();
    const sseEvents = sseText
      .split('\n\n')
      .map((block) => {
        const ev = block.match(/^event:\s*(.+)$/m)?.[1]?.trim();
        const dataStr = block.match(/^data:\s*(.+)$/m)?.[1]?.trim();
        return ev && dataStr ? { event: ev, data: JSON.parse(dataStr) } : null;
      })
      .filter(Boolean);
    assert.ok(sseEvents.some((e) => e.event === 'session'));
    assert.ok(sseEvents.some((e) => e.event === 'step'));
    assert.ok(sseEvents.some((e) => e.event === 'delta'));
    assert.ok(sseEvents.some((e) => e.event === 'artifact'));
    const doneEv = sseEvents.find((e) => e.event === 'done');
    assert.ok(doneEv?.data?.message?.id);
    const streamSessionId = doneEv.data.session_id;
    const streamMsgId = doneEv.data.message.id;
    assert.ok(Array.isArray(doneEv.data.message.followups) && doneEv.data.message.followups.length > 0);

    // Multi-turn follow-up inside the same session
    const followUp = await (await fetch(`${origin}/api/projects/${pid}/ask`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ session_id: streamSessionId, mode: 'ask_data', target_id: 'ds_enterprise_pg', question: '只看排名前 2 的明细' }),
    })).json();
    assert.equal(followUp.success, true);
    assert.equal(followUp.data.message.result_json.rows.length, 2);

    // Inline SQL edit & re-run on existing message
    const rerunRes = await (await fetch(`${origin}/api/projects/${pid}/messages/${streamMsgId}/rerun-sql`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        datasource_id: 'ds_enterprise_pg',
        sql: "SELECT region, ROUND(SUM(revenue), 2) AS total_rev FROM demo_biz.sales_orders WHERE status = 'completed' GROUP BY region ORDER BY total_rev DESC LIMIT 2",
      }),
    })).json();
    assert.equal(rerunRes.success, true);
    assert.equal(rerunRes.data.result_json.rows.length, 2);

    // Pillar 3: Feedback note + enriched list + resolve flywheel
    await fetch(`${origin}/api/projects/${pid}/messages/${streamMsgId}/feedback`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ feedback: 'dislike', note: '需要按大区含税口径计算' }),
    });
    const fbBefore = (await (await fetch(`${origin}/api/projects/${pid}/feedbacks`, { headers: adminHeaders })).json()).data;
    const targetFb = fbBefore.find((f) => f.id === streamMsgId);
    assert.ok(targetFb);
    assert.equal(targetFb.resolved, false);
    assert.equal(targetFb.clean_note, '需要按大区含税口径计算');
    assert.ok(targetFb.question.includes('各大区'));

    const resolvedRes = await (await fetch(`${origin}/api/projects/${pid}/messages/${streamMsgId}/resolve-feedback`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ resolved: true }),
    })).json();
    assert.equal(resolvedRes.success, true);
    assert.equal(resolvedRes.data.resolved, true);

    // 8. Pillar 2: PageIndex Document Upload + 3-Pane Chunks CRUD + Reindex + 2-Stage Retrieve + Ask-Doc Exact Page Citations
    const docFd = new FormData();
    docFd.append('file', new Blob(['# 安全合规手册\n\n## 1. 密钥轮换周期\n生产环境 OpenAPI 密钥每 90 天必须轮换一次。\n'], { type: 'text/markdown' }), 'security-policy.md');
    const upDoc = await (await fetch(`${origin}/api/projects/${pid}/knowledge-bases/kb_enterprise_handbook/documents`, {
      method: 'POST',
      headers: { authorization: `Bearer ${adminToken}` },
      body: docFd,
    })).json();
    assert.equal(upDoc.success, true);
    assert.ok(Array.isArray(upDoc.data.tree_index_json));

    const docChunks = (await (await fetch(`${origin}/api/projects/${pid}/documents/${upDoc.data.id}/chunks`, { headers: adminHeaders })).json()).data;
    assert.ok(docChunks.length >= 1);
    const editChunk = await (await fetch(`${origin}/api/projects/${pid}/chunks/${docChunks[0].id}`, {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({ content: `${docChunks[0].content}\n补充条款：紧急泄露需在 1 小时内吊销。` }),
    })).json();
    assert.equal(editChunk.success, true);
    assert.match(editChunk.data.content, /1 小时内吊销/);

    const reindexRes = await (await fetch(`${origin}/api/projects/${pid}/documents/${upDoc.data.id}/reindex`, {
      method: 'POST',
      headers: adminHeaders,
      body: '{}',
    })).json();
    assert.equal(reindexRes.success, true);
    assert.ok(reindexRes.data.chunk_count >= 1);

    const retrieve2Stage = await (await fetch(`${origin}/api/projects/${pid}/knowledge-bases/kb_enterprise_handbook/retrieve`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ query: 'OpenAPI 密钥 轮换', mode: 'pageindex_hybrid', top_k: 4 }),
    })).json();
    assert.equal(retrieve2Stage.success, true);
    assert.ok(Array.isArray(retrieve2Stage.data.tree_hits));
    assert.ok(Array.isArray(retrieve2Stage.data.hits) && retrieve2Stage.data.hits.length >= 1);
    assert.ok(retrieve2Stage.data.hits[0].lexical_score > 0);
    assert.ok(Array.isArray(retrieve2Stage.data.hits[0].matched_by));

    // 8b. Heavy-Duty Document Ingestion: Download + SHA-256 Dedup + Manual Chunk CRUD + KB Settings + Real XLSX Table Split + Real DOCX/PPTX + Async Queue
    const dlRes = await fetch(`${origin}/api/projects/${pid}/documents/${upDoc.data.id}/download`, { headers: { authorization: `Bearer ${adminToken}` } });
    assert.equal(dlRes.status, 200);
    assert.match(await dlRes.text(), /密钥轮换周期/);

    // Duplicate upload returns 409; ?replace=true overwrites cleanly
    const dupFd = new FormData();
    dupFd.append('file', new Blob(['# 安全合规手册\n\n## 1. 密钥轮换周期\n生产环境 OpenAPI 密钥每 90 天必须轮换一次。\n'], { type: 'text/markdown' }), 'security-policy-dup.md');
    const dupRes = await fetch(`${origin}/api/projects/${pid}/knowledge-bases/kb_enterprise_handbook/documents`, {
      method: 'POST',
      headers: { authorization: `Bearer ${adminToken}` },
      body: dupFd,
    });
    assert.equal(dupRes.status, 409);

    // Manual chunk create & delete
    const addChunk = await (await fetch(`${origin}/api/projects/${pid}/documents/${upDoc.data.id}/chunks`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ page_no: 1, heading: '补充审批规则', content: '所有高危密钥变更需双人复核。', keywords: '双人复核 高危' }),
    })).json();
    assert.equal(addChunk.success, true);
    const delChunk = await (await fetch(`${origin}/api/projects/${pid}/chunks/${addChunk.data.id}`, {
      method: 'DELETE',
      headers: adminHeaders,
    })).json();
    assert.equal(delChunk.success, true);

    // KB settings update (chunk_size=300 so multi-row Excel splits with repeated table headers!)
    const kbUpdate = await (await fetch(`${origin}/api/projects/${pid}/knowledge-bases/kb_enterprise_handbook`, {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({ chunk_config_json: { strategy: 'semantic', chunk_size: 320, chunk_overlap: 40, preserve_tables: true, render_pages: true } }),
    })).json();
    assert.equal(kbUpdate.success, true);
    assert.equal(kbUpdate.data.chunk_config_json.chunk_size, 320);

    // Real XLSX with merged cells + 25 rows -> verify repeated header row on every split table chunk
    const xlsxRows = [['大区', '城市级别', '普通员工住宿标准', '经理住宿标准']];
    for (let i = 1; i <= 24; i++) {
      xlsxRows.push([i <= 12 ? '华东大区' : '华南大区', `城市档位-${i}`, `${480 + i * 10}元/晚`, `${680 + i * 10}元/晚`]);
    }
    const ws = XLSX.utils.aoa_to_sheet(xlsxRows);
    ws['!merges'] = [{ s: { r: 1, c: 0 }, e: { r: 3, c: 0 } }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, '差旅标准明细');
    const xlsxBuf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
    const xlsxFd = new FormData();
    xlsxFd.append('file', new Blob([xlsxBuf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), 'travel-table.xlsx');
    const upXlsx = await (await fetch(`${origin}/api/projects/${pid}/knowledge-bases/kb_enterprise_handbook/documents`, {
      method: 'POST',
      headers: { authorization: `Bearer ${adminToken}` },
      body: xlsxFd,
    })).json();
    assert.equal(upXlsx.success, true);
    const xlsxChunks = (await (await fetch(`${origin}/api/projects/${pid}/documents/${upXlsx.data.id}/chunks`, { headers: adminHeaders })).json()).data;
    const tableChunks = xlsxChunks.filter((c) => c.chunk_type === 'table');
    assert.ok(tableChunks.length >= 2, `Expected split table chunks, got ${tableChunks.length}`);
    assert.ok(tableChunks.every((c) => c.content.includes('| 大区 | 城市级别 |')), 'Every split Excel table chunk must repeat header row');

    // Real DOCX (ZIP with styles.xml + Heading1/2 + real Word table) uploaded via ?async=true queue
    const docxWork = mkdtempSync(join(tmpdir(), 'ng-docx-'));
    try {
      const zipDir = join(docxWork, 'pkg');
      execFileSync('mkdir', ['-p', join(zipDir, 'word'), join(zipDir, '_rels')]);
      writeFileSync(join(zipDir, '[Content_Types].xml'), `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`);
      writeFileSync(join(zipDir, '_rels', '.rels'), `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`);
      writeFileSync(join(zipDir, 'word', 'styles.xml'), `<?xml version="1.0" encoding="UTF-8"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:pPr><w:outlineLvl w:val="0"/></w:pPr></w:style><w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:pPr><w:outlineLvl w:val="1"/></w:pPr></w:style></w:styles>`);
      writeFileSync(join(zipDir, 'word', 'document.xml'), `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>第一章 数据安全规范</w:t></w:r></w:p><w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t>1.1 分级脱敏标准</w:t></w:r></w:p><w:p><w:r><w:t>核心人事与财务字段对外供数前必须按分级规则脱敏。</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>安全等级</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>脱敏策略</w:t></w:r></w:p></w:tc></w:tr><w:tr><w:tc><w:p><w:r><w:t>L4 绝密</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>禁止明文导出</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>`);
      const docxPath = join(docxWork, 'security-spec.docx');
      execFileSync('zip', ['-qr', docxPath, '.'], { cwd: zipDir });
      const docxBuf = readFileSync(docxPath);
      const docxFd = new FormData();
      docxFd.append('file', new Blob([docxBuf], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }), 'security-spec.docx');
      const asyncResp = await fetch(`${origin}/api/projects/${pid}/knowledge-bases/kb_enterprise_handbook/documents?async=true`, {
        method: 'POST',
        headers: { authorization: `Bearer ${adminToken}` },
        body: docxFd,
      });
      assert.equal(asyncResp.status, 202);
      const asyncDoc = (await asyncResp.json()).data;

      // Poll until async ingestion completes
      let readyDoc = null;
      for (let i = 0; i < 40; i++) {
        await new Promise((r) => setTimeout(r, 250));
        const d = (await (await fetch(`${origin}/api/projects/${pid}/documents/${asyncDoc.id}`, { headers: adminHeaders })).json()).data;
        if (d.status === 'ready' || d.status === 'failed') {
          readyDoc = d;
          break;
        }
      }
      assert.equal(readyDoc?.status, 'ready');
      assert.equal(readyDoc.parse_progress, 100);
      assert.ok(readyDoc.tree_index_json.some((n) => n.title.includes('第一章 数据安全规范')));
      assert.match(readyDoc.pages_json[0].content, /\| 安全等级 \| 脱敏策略 \|/);

      // If LibreOffice + pdftoppm rendered page 1 image, verify image endpoint returns valid PNG
      if (readyDoc.parse_meta_json?.rendered_pages?.includes(1)) {
        const imgRes = await fetch(`${origin}/api/projects/${pid}/documents/${asyncDoc.id}/pages/1/image?token=${encodeURIComponent(adminToken)}`);
        assert.equal(imgRes.status, 200);
        assert.equal(imgRes.headers.get('content-type'), 'image/png');
        const pngBytes = new Uint8Array(await imgRes.arrayBuffer());
        assert.equal(pngBytes[0], 0x89); // PNG magic byte
      }
    } finally {
      rmSync(docxWork, { recursive: true, force: true });
    }

    const askDoc = await (await fetch(`${origin}/api/projects/${pid}/ask`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ mode: 'ask_doc', target_id: 'kb_enterprise_handbook', question: '生产环境 OpenAPI 密钥多久轮换一次？' }),
    })).json();
    assert.equal(askDoc.success, true);
    assert.ok(askDoc.data.message.citations_json.length >= 1);
    assert.match(askDoc.data.message.content, /90/);

    // 9. OpenAPI Publish Group v1 Key Auth + Strict Scope Enforcement + Audit Logs
    const oapiRes = await (await fetch(`${origin}/api/openapi/v1/projects/${pid}/ask`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': 'ngk_demo_neigong_oss_2026' },
      body: JSON.stringify({ mode: 'ask_data', question: '各大区已确认营收和毛利排名是多少？' }),
    })).json();
    assert.equal(oapiRes.success, true);
    assert.equal(oapiRes.data.result.rows.length, 4);

    const scopedGroup = (await (await fetch(`${origin}/api/projects/${pid}/publish-groups`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        name: '仅问数受限发布组',
        allowed_modes: ['ask_data'],
        bound_datasource_ids: ['ds_enterprise_pg'],
        bound_kb_ids: [],
      }),
    })).json()).data;
    const forbiddenDoc = await fetch(`${origin}/api/openapi/v1/projects/${pid}/ask`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': scopedGroup.api_key },
      body: JSON.stringify({ mode: 'ask_doc', question: '差旅标准' }),
    });
    assert.equal(forbiddenDoc.status, 403);
    const forbiddenDs = await fetch(`${origin}/api/openapi/v1/projects/${pid}/ask`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': scopedGroup.api_key },
      body: JSON.stringify({ mode: 'ask_data', target_id: 'unauthorized_ds', question: 'test' }),
    });
    assert.equal(forbiddenDs.status, 403);
    const pubLogs = (await (await fetch(`${origin}/api/projects/${pid}/publish-groups/pub_demo_default/logs`, { headers: adminHeaders })).json()).data;
    assert.ok(pubLogs.length >= 1);

    // 9b. Native Streamable HTTP MCP Server (JSON-RPC 2.0: initialize, tools/list, tools/call, scope guard)
    const mcpCall = async (apiKey, method, params = {}) => (await fetch(`${origin}/api/mcp/v1/projects/${pid}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    })).json();

    const mcpInit = await mcpCall('ngk_demo_neigong_oss_2026', 'initialize');
    assert.equal(mcpInit.result.protocolVersion, '2025-03-26');
    assert.equal(mcpInit.result.serverInfo.name, 'neigong-data-mcp');

    const mcpToolsFull = await mcpCall('ngk_demo_neigong_oss_2026', 'tools/list');
    const toolNames = mcpToolsFull.result.tools.map((t) => t.name);
    const readOnlyNames = ['ask_hybrid', 'ask_data', 'list_tables', 'list_metrics', 'run_readonly_sql', 'ask_doc', 'list_documents', 'search_documents'];
    for (const expected of [...readOnlyNames, 'submit_feedback']) {
      assert.ok(toolNames.includes(expected), `Missing MCP tool: ${expected}`);
    }
    assert.ok(
      mcpToolsFull.result.tools
        .filter((t) => readOnlyNames.includes(t.name))
        .every((t) => t.annotations?.readOnlyHint === true && t.annotations?.destructiveHint === false),
      'All NeiGong-Data query/discovery MCP tools should advertise readOnlyHint=true',
    );
    const fbTool = mcpToolsFull.result.tools.find((t) => t.name === 'submit_feedback');
    assert.equal(fbTool?.annotations?.readOnlyHint, false);
    assert.equal(fbTool?.annotations?.destructiveHint, false);

    const mcpToolsScoped = await mcpCall(scopedGroup.api_key, 'tools/list');
    assert.ok(!mcpToolsScoped.result.tools.some((t) => t.name === 'ask_doc'));
    assert.ok(!mcpToolsScoped.result.tools.some((t) => t.name === 'list_documents'));
    const mcpForbiddenTool = await mcpCall(scopedGroup.api_key, 'tools/call', { name: 'ask_doc', arguments: { question: '差旅标准' } });
    assert.equal(mcpForbiddenTool.error.code, -32003);

    const mcpListTables = await mcpCall('ngk_demo_neigong_oss_2026', 'tools/call', { name: 'list_tables', arguments: {} });
    assert.equal(mcpListTables.result.isError, false);
    assert.ok(mcpListTables.result.structuredContent.tables.length >= 2);

    const mcpListMetrics = await mcpCall('ngk_demo_neigong_oss_2026', 'tools/call', { name: 'list_metrics', arguments: {} });
    assert.equal(mcpListMetrics.result.isError, false);
    assert.ok(Array.isArray(mcpListMetrics.result.structuredContent.metrics));
    assert.ok(mcpListMetrics.result.structuredContent.metrics.length >= 1);

    const mcpListDocs = await mcpCall('ngk_demo_neigong_oss_2026', 'tools/call', { name: 'list_documents', arguments: {} });
    assert.equal(mcpListDocs.result.isError, false);
    assert.ok(Array.isArray(mcpListDocs.result.structuredContent.knowledge_bases));
    assert.ok(mcpListDocs.result.structuredContent.documents.length >= 1);

    // Hybrid Auto Ask (Data + Policy Document combined in one turn!)
    const mcpHybrid = await mcpCall('ngk_demo_neigong_oss_2026', 'tools/call', {
      name: 'ask_hybrid',
      arguments: { question: '华东大区已确认营收排名如何？公司规定的预算预警红线是多少？' },
    });
    assert.equal(mcpHybrid.result.isError, false);
    assert.ok(mcpHybrid.result.structuredContent.sql_query.length > 0);
    assert.ok(mcpHybrid.result.structuredContent.citations.length >= 1);

    // MCP submit_feedback flows straight into feedback-to-semantics flywheel
    const mcpFb = await mcpCall('ngk_demo_neigong_oss_2026', 'tools/call', {
      name: 'submit_feedback',
      arguments: {
        question: '华东大区已确认营收排名如何？',
        feedback: 'dislike',
        note: '请按季度口径汇总并剔除退单',
        sql_query: mcpHybrid.result.structuredContent.sql_query,
        mode: 'hybrid',
      },
    });
    assert.equal(mcpFb.result.isError, false);
    assert.equal(mcpFb.result.structuredContent.status, 'recorded');
    assert.ok(mcpFb.result.structuredContent.feedback_id);
    const fbListRes = await (await fetch(`${origin}/api/projects/${pid}/feedbacks`, { headers: adminHeaders })).json();
    assert.equal(fbListRes.success, true);
    assert.ok(
      fbListRes.data.some((f) => f.id === mcpFb.result.structuredContent.feedback_id && f.clean_note.includes('请按季度口径汇总')),
      'MCP submit_feedback record should appear in feedback flywheel',
    );

    // 9c. AES-256-GCM Secret Encryption at Rest + Column-Level Data Masking Guard
    const encModel = await (await fetch(`${origin}/api/admin/models`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ name: 'EncTestModel', provider: 'deepseek', category: 'llm', model_name: 'deepseek-chat', api_base: 'https://api.deepseek.com/v1', api_key: 'sk-test-secret-998877' }),
    })).json();
    assert.equal(encModel.success, true);
    const rawKeyRow = await pool.query(`SELECT api_key FROM public.ng_models WHERE id=$1`, [encModel.data.id]);
    assert.ok(rawKeyRow.rows[0].api_key.startsWith('enc:v1:'), 'Model API key must be AES-256-GCM encrypted in DB');
    assert.ok(!rawKeyRow.rows[0].api_key.includes('sk-test-secret-998877'));

    // Apply column-level mask rule to customer_tier and verify MCP run_readonly_sql masks it automatically
    const tblRow = (await pool.query(`SELECT columns_json FROM public.ng_table_schemas WHERE id='tbl_sales_orders'`)).rows[0];
    const maskedCols = tblRow.columns_json.map((c) => (c.name === 'customer_tier' ? { ...c, mask_rule: 'hide_detail' } : c));
    await fetch(`${origin}/api/projects/${pid}/tables/tbl_sales_orders`, {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({ columns_json: maskedCols }),
    });
    const mcpMaskedSql = await mcpCall('ngk_demo_neigong_oss_2026', 'tools/call', {
      name: 'run_readonly_sql',
      arguments: { sql: 'SELECT order_id, customer_tier FROM demo_biz.sales_orders LIMIT 2' },
    });
    assert.equal(mcpMaskedSql.result.structuredContent.rows[0].customer_tier, '[受控字段·仅聚合]');
    assert.ok(mcpMaskedSql.result.structuredContent.masked_columns.includes('customer_tier'));

    // 10. Pillar 4: System Admin Model Test + Filtered Session Browser + Context Insights Trends
    const modelTest = await (await fetch(`${origin}/api/admin/models/test`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ model_id: 'mdl_dsh_local' }),
    })).json();
    assert.equal(modelTest.success, true);
    assert.equal(modelTest.data.ok, true);

    const adminSess = await (await fetch(`${origin}/api/admin/sessions?mode=ask_data`, { headers: adminHeaders })).json();
    assert.ok(adminSess.data.length >= 2);
    assert.ok(adminSess.data.every((s) => s.mode === 'ask_data'));

    const insights = await (await fetch(`${origin}/api/admin/llm-usage?days=7`, { headers: adminHeaders })).json();
    assert.ok(insights.data.summary.total_calls >= 3);
    assert.ok(Array.isArray(insights.data.daily_trend) && insights.data.daily_trend.length >= 1);
    assert.ok(Array.isArray(insights.data.by_project) && insights.data.by_project.length >= 1);

    // 11. DSH-NeiGong Outbound `ee_jwt` RS256 JWKS Real-User Auth & Fail-Closed Isolation
    const b64u = (v) => Buffer.from(v).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
    const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'data-kid-1', use: 'sig', alg: 'RS256' };
    const jwksServer = http.createServer((req, res) => {
      if (req.url === '/.well-known/jwks.json') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ keys: [jwk] }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise((resolve) => jwksServer.listen(0, '127.0.0.1', resolve));
    const jwksIssuer = `http://127.0.0.1:${jwksServer.address().port}`;
    const signJwt = (payload) => {
      const body = `${b64u(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: 'data-kid-1' }))}.${b64u(JSON.stringify(payload))}`;
      const signer = createSign('RSA-SHA256');
      signer.update(body);
      signer.end();
      return `${body}.${b64u(signer.sign(privateKey))}`;
    };

    const prevIssuer = process.env.NEIGONG_EE_ISSUER;
    const prevAud = process.env.NEIGONG_EE_AUDIENCE;
    process.env.NEIGONG_EE_ISSUER = jwksIssuer;
    process.env.NEIGONG_EE_AUDIENCE = 'neigong-data';
    try {
      const nowSec = Math.floor(Date.now() / 1000);
      const makeDataJwt = (extra) => signJwt({ iss: jwksIssuer, aud: 'neigong-data', iat: nowSec, exp: nowSec + 300, ...extra });

      const mcpJwt = async (jwt, method, params = {}) => {
        const res = await fetch(`${origin}/api/mcp/v1/projects/${pid}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jwt}` },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        });
        return { status: res.status, json: await res.json() };
      };

      // System discovery token: initialize (with instructions) & tools/list succeed, tools/call blocked (-32003)
      const sysJwt = makeDataJwt({ sub: 'system', sys: true });
      const sysInit = await mcpJwt(sysJwt, 'initialize');
      assert.equal(sysInit.status, 200);
      assert.ok(String(sysInit.json.result.instructions || '').includes('NeiGong-Data'));
      const sysList = await mcpJwt(sysJwt, 'tools/list');
      assert.equal(sysList.json.result.tools.length, 9);
      const sysBlocked = await mcpJwt(sysJwt, 'tools/call', { name: 'list_tables', arguments: {} });
      assert.equal(sysBlocked.json.error.code, -32003);

      // Active admin user succeeds and returns verified caller metadata
      const adminJwt = makeDataJwt({ sub: 'u_admin', preferred_username: 'admin' });
      const adminCall = await mcpJwt(adminJwt, 'tools/call', { name: 'list_tables', arguments: {} });
      assert.equal(adminCall.status, 200);
      assert.equal(adminCall.json.result.isError, false);
      assert.equal(adminCall.json.result.structuredContent.caller.username, 'admin');

      // Ghost user rejected Fail-Closed (403 / -32003)
      const ghostJwt = makeDataJwt({ sub: 'u_ghost', preferred_username: 'ghost_nonmember' });
      const ghostRes = await mcpJwt(ghostJwt, 'tools/list');
      assert.equal(ghostRes.status, 403);
      assert.equal(ghostRes.json.error.code, -32003);

      // Wrong aud rejected (401)
      const badAudJwt = makeDataJwt({ sub: 'u_admin', preferred_username: 'admin', aud: 'other-service' });
      const badAudRes = await mcpJwt(badAudJwt, 'tools/list');
      assert.equal(badAudRes.status, 401);

      // 11b. SQL-level Row-Level Security (RLS) driven by ee_jwt claims
      const rlsSave = await (await fetch(`${origin}/api/projects/${pid}/tables/tbl_sales_orders`, {
        method: 'PUT',
        headers: adminHeaders,
        body: JSON.stringify({ rls_column: 'region', rls_claim: 'dept', rls_bypass_admin: true }),
      })).json();
      assert.equal(rlsSave.success, true);
      assert.equal(rlsSave.data.rls_column, 'region');
      assert.equal(rlsSave.data.rls_claim, 'dept');

      // Non-admin viewer with dept='华东' sees ONLY 华东 even on GROUP BY aggregate query
      const viewerEastJwt = makeDataJwt({ sub: 'u_viewer', preferred_username: 'viewer', dept: '华东' });
      const viewerEastRes = await mcpJwt(viewerEastJwt, 'tools/call', {
        name: 'run_readonly_sql',
        arguments: { sql: 'SELECT region, COUNT(*)::int AS cnt FROM demo_biz.sales_orders GROUP BY region' },
      });
      assert.equal(viewerEastRes.status, 200);
      assert.equal(viewerEastRes.json.result.isError, false);
      assert.equal(viewerEastRes.json.result.structuredContent.rows.length, 1);
      assert.equal(viewerEastRes.json.result.structuredContent.rows[0].region, '华东');
      assert.equal(viewerEastRes.json.result.structuredContent.rls_applied[0].value, '华东');
      assert.equal(viewerEastRes.json.result.structuredContent.caller.dept, '华东');
      assert.equal(viewerEastRes.json.result.structuredContent.caller.is_admin, false);

      // ask_data also promotes rls_applied to top-level structuredContent
      const viewerAskRes = await mcpJwt(viewerEastJwt, 'tools/call', {
        name: 'ask_data',
        arguments: { question: '各大区已确认营收和毛利排名是多少？' },
      });
      assert.equal(viewerAskRes.status, 200);
      assert.equal(viewerAskRes.json.result.isError, false);
      assert.equal(viewerAskRes.json.result.structuredContent.rls_applied?.[0]?.value, '华东');

      // Non-admin viewer WITHOUT dept claim is blocked Fail-Closed (-32003)
      const viewerNoDeptJwt = makeDataJwt({ sub: 'u_viewer', preferred_username: 'viewer' });
      const viewerBlocked = await mcpJwt(viewerNoDeptJwt, 'tools/call', {
        name: 'run_readonly_sql',
        arguments: { sql: 'SELECT region, COUNT(*)::int AS cnt FROM demo_biz.sales_orders GROUP BY region' },
      });
      assert.equal(viewerBlocked.json.error.code, -32003);

      // Comma-join bypass attempt is blocked Fail-Closed (-32003)
      const commaBypass = await mcpJwt(viewerEastJwt, 'tools/call', {
        name: 'run_readonly_sql',
        arguments: { sql: 'SELECT s.region FROM demo_biz.dept_budgets b, demo_biz.sales_orders s LIMIT 2' },
      });
      assert.equal(commaBypass.json.error.code, -32003);

      // Admin with rls_bypass_admin=true sees all 4 regions
      const adminFullSql = await mcpJwt(adminJwt, 'tools/call', {
        name: 'run_readonly_sql',
        arguments: { sql: 'SELECT region, COUNT(*)::int AS cnt FROM demo_biz.sales_orders GROUP BY region' },
      });
      assert.equal(adminFullSql.json.result.isError, false);
      assert.equal(adminFullSql.json.result.structuredContent.rows.length, 4);
      assert.equal(adminFullSql.json.result.structuredContent.rls_applied[0].bypassed, 'admin');

      // Natural language ask_data also enforces SQL-level RLS for viewer
      const viewerAskData = await mcpJwt(viewerEastJwt, 'tools/call', {
        name: 'ask_data',
        arguments: { question: '各大区已确认营收和毛利排名是多少？' },
      });
      assert.equal(viewerAskData.json.result.isError, false);
      assert.equal(viewerAskData.json.result.structuredContent.result.rows.length, 1);
      assert.ok(
        Object.values(viewerAskData.json.result.structuredContent.result.rows[0]).includes('华东'),
        'Expected ask_data row to contain 华东 only',
      );
      assert.equal(viewerAskData.json.result.structuredContent.result.rls_applied[0].value, '华东');

      // 12. Feedback-to-Semantics Flywheel (corrected SQL promote-example + promote-memory + auto-resolve)
      const fbList = (await (await fetch(`${origin}/api/projects/${pid}/feedbacks`, { headers: adminHeaders })).json()).data;
      assert.ok(fbList.length >= 1, 'Expected at least 1 feedback entry');
      const targetFbId = fbList[0].id;

      // Reject non-read-only SQL in promote-example
      const badSqlPromote = await fetch(`${origin}/api/projects/${pid}/messages/${targetFbId}/promote-example`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ question: '危险SQL测试', sql_query: 'DROP TABLE demo_biz.sales_orders' }),
      });
      assert.equal(badSqlPromote.status, 422);

      // Promote corrected read-only SQL and auto-resolve feedback
      const correctedSql = "SELECT region, SUM(revenue) AS rev FROM demo_biz.sales_orders WHERE status = 'completed' GROUP BY region";
      const promotedEx = await (await fetch(`${origin}/api/projects/${pid}/messages/${targetFbId}/promote-example`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          question: '华东与全国各区已确认营收统计',
          sql_query: correctedSql,
          explanation: '人工纠偏：补充 status = completed 条件',
        }),
      })).json();
      assert.equal(promotedEx.success, true);
      assert.equal(promotedEx.data.sql_query, correctedSql);
      assert.equal(promotedEx.data.resolved, true);

      // Promote disambiguation memory from feedback
      const promotedMem = await (await fetch(`${origin}/api/projects/${pid}/messages/${targetFbId}/promote-memory`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          phrase: '长三角区域',
          canonical_value: '华东',
          target_table: 'demo_biz.sales_orders',
          target_column: 'region',
          notes: '反馈飞轮沉淀的区域口径映射',
        }),
      })).json();
      assert.equal(promotedMem.success, true);
      assert.equal(promotedMem.data.phrase, '长三角区域');
      assert.equal(promotedMem.data.canonical_value, '华东');
    } finally {
      if (prevIssuer === undefined) delete process.env.NEIGONG_EE_ISSUER;
      else process.env.NEIGONG_EE_ISSUER = prevIssuer;
      if (prevAud === undefined) delete process.env.NEIGONG_EE_AUDIENCE;
      else process.env.NEIGONG_EE_AUDIENCE = prevAud;
      await new Promise((resolve) => jwksServer.close(resolve));
    }
  } finally {
    if (host) await host.close();
    await pool.end();
    rmSync(storageDir, { recursive: true, force: true });
    try { runPg('dropdb', ['--force', dbName]); } catch {}
  }
});
