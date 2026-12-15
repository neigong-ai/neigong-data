import pg from 'pg';
import { ensureCoreSchema, hashPassword, parseDocument } from '../src/index.js';

const { Pool } = pg;

function parsePgUrl(rawUrl) {
  const u = new URL(rawUrl);
  return {
    host: u.hostname || '127.0.0.1',
    port: Number(u.port || 5432),
    database: decodeURIComponent((u.pathname || '/neigong_oss_base').replace(/^\//, '')),
    username: decodeURIComponent(u.username || 'neigong'),
    password: decodeURIComponent(u.password || ''),
  };
}

export async function seedDemoData(databaseUrl = process.env.NEIGONG_DATABASE_URL || process.env.DATABASE_URL) {
  if (!databaseUrl) {
    throw new Error('NEIGONG_DATABASE_URL is required');
  }
  const pool = new Pool({ connectionString: databaseUrl });
  try {
    await ensureCoreSchema(pool);

    // 1. Seed Demo Users (Admin / Maintainer / Viewer)
    const users = [
      { id: 'u_admin', username: 'admin', full_name: '系统管理员', email: 'admin@neigong.local', password: 'Admin@NeiGong2026!', is_admin: true, can_create_project: true },
      { id: 'u_analyst', username: 'analyst', full_name: '数据工程师林溪', email: 'analyst@neigong.local', password: 'Analyst@NeiGong2026!', is_admin: false, can_create_project: true },
      { id: 'u_viewer', username: 'viewer', full_name: '业务分析师周明', email: 'viewer@neigong.local', password: 'Viewer@NeiGong2026!', is_admin: false, can_create_project: false },
    ];

    for (const u of users) {
      await pool.query(
        `INSERT INTO public.ng_users (id, username, full_name, email, password_hash, is_admin, can_create_project, is_active)
         VALUES ($1, $2, $3, $4, $5, $6, $7, TRUE)
         ON CONFLICT (username) DO UPDATE SET full_name = EXCLUDED.full_name, is_admin = EXCLUDED.is_admin`,
        [u.id, u.username, u.full_name, u.email, hashPassword(u.password), u.is_admin, u.can_create_project],
      );
    }

    const adminRow = (await pool.query(`SELECT id FROM public.ng_users WHERE username = 'admin'`)).rows[0];
    const analystRow = (await pool.query(`SELECT id FROM public.ng_users WHERE username = 'analyst'`)).rows[0];
    const viewerRow = (await pool.query(`SELECT id FROM public.ng_users WHERE username = 'viewer'`)).rows[0];

    // 2. Seed Default Project
    const projectId = 'proj_enterprise_demo';
    await pool.query(
      `INSERT INTO public.ng_projects (id, name, description, created_by)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, description = EXCLUDED.description`,
      [
        projectId,
        '企业数智示范空间',
        '基于 DeepSeek DSH + PageIndex RAG + Wren MDL/Vanna 开源语义层的智能问数与文档问答示范项目',
        adminRow.id,
      ],
    );

    const memberships = [
      { id: 'mem_admin', userId: adminRow.id, role: 'project_admin' },
      { id: 'mem_analyst', userId: analystRow.id, role: 'maintainer' },
      { id: 'mem_viewer', userId: viewerRow.id, role: 'viewer' },
    ];
    for (const m of memberships) {
      await pool.query(
        `INSERT INTO public.ng_project_members (id, project_id, user_id, role)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (project_id, user_id) DO UPDATE SET role = EXCLUDED.role`,
        [m.id, projectId, m.userId, m.role],
      );
    }

    // 3. Seed Global Models
    await pool.query(
      `INSERT INTO public.ng_models (id, project_id, name, provider, category, model_name, api_base, api_key, dimension, is_default, is_enabled)
       VALUES
         ('mdl_dsh_local', NULL, 'DSH 内置推理引擎（零密钥本地可运行）', 'local-dsh', 'llm', 'dsh-planner-v1', 'local://dsh', '', NULL, TRUE, TRUE),
         ('mdl_deepseek_v3', NULL, 'DeepSeek-V3 (OpenAI Compatible)', 'deepseek', 'llm', 'deepseek-chat', 'https://api.deepseek.com/v1', '', NULL, FALSE, TRUE),
         ('mdl_bge_m3', NULL, 'BGE-M3 Embedding', 'openai-compatible', 'embedding', 'BAAI/bge-m3', 'http://127.0.0.1:11434/v1', '', 1024, TRUE, TRUE)
       ON CONFLICT (id) DO NOTHING`,
    );

    // 4. Create Realistic Analytics Demo Schema (demo_biz) inside PostgreSQL
    await pool.query(`
      CREATE SCHEMA IF NOT EXISTS demo_biz;

      CREATE TABLE IF NOT EXISTS demo_biz.department_budgets (
        dept_code VARCHAR(32) PRIMARY KEY,
        dept_name VARCHAR(64) NOT NULL,
        region VARCHAR(32) NOT NULL,
        fiscal_year INTEGER NOT NULL,
        annual_budget NUMERIC(14, 2) NOT NULL,
        headcount INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS demo_biz.sales_orders (
        order_id VARCHAR(32) PRIMARY KEY,
        order_month VARCHAR(16) NOT NULL,
        dept_code VARCHAR(32) NOT NULL REFERENCES demo_biz.department_budgets(dept_code),
        region VARCHAR(32) NOT NULL,
        product_line VARCHAR(64) NOT NULL,
        customer_tier VARCHAR(32) NOT NULL,
        revenue NUMERIC(14, 2) NOT NULL,
        cost NUMERIC(14, 2) NOT NULL,
        status VARCHAR(32) NOT NULL
      );
    `);

    await pool.query(`
      INSERT INTO demo_biz.department_budgets (dept_code, dept_name, region, fiscal_year, annual_budget, headcount) VALUES
        ('D_EAST', '华东事业部', '华东', 2026, 4800000, 42),
        ('D_NORTH', '华北事业部', '华北', 2026, 3900000, 35),
        ('D_SOUTH', '华南事业部', '华南', 2026, 3600000, 31),
        ('D_WEST', '西南事业部', '西南', 2026, 2200000, 19)
      ON CONFLICT (dept_code) DO NOTHING;

      INSERT INTO demo_biz.sales_orders (order_id, order_month, dept_code, region, product_line, customer_tier, revenue, cost, status) VALUES
        ('SO-2026-001', '2026-01', 'D_EAST',  '华东', '数据平台', '头部企业', 1280000, 520000, 'completed'),
        ('SO-2026-002', '2026-01', 'D_NORTH', '华北', '智能体套件', '政企客户', 960000,  410000, 'completed'),
        ('SO-2026-003', '2026-02', 'D_SOUTH', '华南', '数据平台', '头部企业', 1120000, 460000, 'completed'),
        ('SO-2026-004', '2026-02', 'D_EAST',  '华东', '文档知识库', '成长客户', 640000,  210000, 'completed'),
        ('SO-2026-005', '2026-03', 'D_NORTH', '华北', '数据平台', '政企客户', 1350000, 560000, 'completed'),
        ('SO-2026-006', '2026-03', 'D_WEST',  '西南', '文档知识库', '成长客户', 520000,  190000, 'completed'),
        ('SO-2026-007', '2026-04', 'D_EAST',  '华东', '智能体套件', '头部企业', 1580000, 610000, 'completed'),
        ('SO-2026-008', '2026-04', 'D_SOUTH', '华南', '智能体套件', '头部企业', 1090000, 440000, 'completed'),
        ('SO-2026-009', '2026-05', 'D_NORTH', '华北', '文档知识库', '政企客户', 780000,  290000, 'completed'),
        ('SO-2026-010', '2026-05', 'D_EAST',  '华东', '数据平台', '头部企业', 1690000, 650000, 'completed'),
        ('SO-2026-011', '2026-06', 'D_SOUTH', '华南', '数据平台', '成长客户', 920000,  370000, 'completed'),
        ('SO-2026-012', '2026-06', 'D_WEST',  '西南', '智能体套件', '政企客户', 680000,  260000, 'pending')
      ON CONFLICT (order_id) DO NOTHING;
    `);

    // 5. Register Demo PostgreSQL Datasource & Sync MDL Metadata
    const pgConn = parsePgUrl(databaseUrl);
    const dsId = 'ds_enterprise_pg';
    await pool.query(
      `INSERT INTO public.ng_datasources (id, project_id, name, db_type, host, port, database_name, username, password, file_path, description, status, last_synced_at, created_by)
       VALUES ($1, $2, $3, 'postgresql', $4, $5, $6, $7, $8, '', $9, 'ready', NOW(), $10)
       ON CONFLICT (id) DO UPDATE SET host = EXCLUDED.host, port = EXCLUDED.port, database_name = EXCLUDED.database_name, username = EXCLUDED.username, password = EXCLUDED.password, status = 'ready'`,
      [
        dsId,
        projectId,
        '企业经营分析库（PostgreSQL）',
        pgConn.host,
        pgConn.port,
        pgConn.database,
        pgConn.username,
        pgConn.password,
        '包含 2026 年各区域销售订单（sales_orders）与事业部预算编制（department_budgets）分析表',
        adminRow.id,
      ],
    );

    const salesColumns = [
      { name: 'order_id', data_type: 'varchar', display_name: '订单编号', description: '销售订单唯一编码' },
      { name: 'order_month', data_type: 'varchar', display_name: '订单月份', description: '签单月份，格式 YYYY-MM' },
      { name: 'dept_code', data_type: 'varchar', display_name: '事业部编码', description: '关联 department_budgets.dept_code' },
      { name: 'region', data_type: 'varchar', display_name: '大区', description: '华东 / 华北 / 华南 / 西南' },
      { name: 'product_line', data_type: 'varchar', display_name: '产品线', description: '数据平台 / 智能体套件 / 文档知识库' },
      { name: 'customer_tier', data_type: 'varchar', display_name: '客户分层', description: '头部企业 / 政企客户 / 成长客户' },
      { name: 'revenue', data_type: 'numeric', display_name: '订单营收（元）', description: '含税合同收入金额' },
      { name: 'cost', data_type: 'numeric', display_name: '交付成本（元）', description: '项目直接成本' },
      { name: 'status', data_type: 'varchar', display_name: '订单状态', description: 'completed=已确认收入，pending=待验收' },
    ];
    const budgetColumns = [
      { name: 'dept_code', data_type: 'varchar', display_name: '事业部编码', description: '主键编码' },
      { name: 'dept_name', data_type: 'varchar', display_name: '事业部名称', description: '部门中文名' },
      { name: 'region', data_type: 'varchar', display_name: '所属大区', description: '华东 / 华北 / 华南 / 西南' },
      { name: 'fiscal_year', data_type: 'integer', display_name: '财年', description: '预算年度' },
      { name: 'annual_budget', data_type: 'numeric', display_name: '年度预算（元）', description: '年度核定费用预算' },
      { name: 'headcount', data_type: 'integer', display_name: '编制人数', description: '事业部在编人数' },
    ];

    await pool.query(
      `INSERT INTO public.ng_table_schemas (id, project_id, datasource_id, schema_name, table_name, display_name, description, primary_time_column, row_count, columns_json, is_enabled)
       VALUES
         ('tbl_sales_orders', $1, $2, 'demo_biz', 'sales_orders', '销售订单明细表', '2026年各区域及产品线的销售订单与毛利明细', 'order_month', 12, $3::jsonb, TRUE),
         ('tbl_dept_budgets', $1, $2, 'demo_biz', 'department_budgets', '事业部预算与编制表', '各事业部年度预算与在编人数基线表', 'fiscal_year', 4, $4::jsonb, TRUE)
       ON CONFLICT (datasource_id, schema_name, table_name) DO UPDATE
       SET display_name = EXCLUDED.display_name, description = EXCLUDED.description, columns_json = EXCLUDED.columns_json, row_count = EXCLUDED.row_count`,
      [projectId, dsId, JSON.stringify(salesColumns), JSON.stringify(budgetColumns)],
    );

    await pool.query(
      `INSERT INTO public.ng_table_relations (id, project_id, datasource_id, from_table, from_column, to_table, to_column, join_type, description)
       VALUES ('rel_orders_budget', $1, $2, 'demo_biz.sales_orders', 'dept_code', 'demo_biz.department_budgets', 'dept_code', 'N:1', '销售订单按事业部编码关联预算编制表')
       ON CONFLICT (id) DO NOTHING`,
      [projectId, dsId],
    );

    // 6. Seed MDL Metrics, Glossary, Vanna SQL Examples, Disambiguation Memories & Benchmarks
    const metrics = [
      {
        id: 'met_confirmed_rev',
        name: '已确认总营收',
        aliases: ['确认营收', '大区营收'],
        category: '财务营收',
        description: '仅统计订单状态为 completed 的合同营收总额（按大区汇总）',
        sql_formula: `SELECT region AS "大区", SUM(revenue) AS "已确认营收", SUM(revenue - cost) AS "毛利" FROM demo_biz.sales_orders WHERE status = 'completed' GROUP BY region ORDER BY SUM(revenue) DESC`,
        related_tables: ['demo_biz.sales_orders'],
      },
      {
        id: 'met_monthly_trend',
        name: '月度营收趋势',
        aliases: ['按月营收', '月度收入'],
        category: '经营趋势',
        description: '按月统计已确认订单的营收与毛利变化趋势',
        sql_formula: `SELECT order_month AS "月份", SUM(revenue) AS "月度营收", SUM(revenue - cost) AS "月度毛利" FROM demo_biz.sales_orders WHERE status = 'completed' GROUP BY order_month ORDER BY order_month ASC`,
        related_tables: ['demo_biz.sales_orders'],
      },
      {
        id: 'met_product_mix',
        name: '产品线营收与毛利率',
        aliases: ['产品线毛利', '各产品线收入'],
        category: '产品分析',
        description: '按产品线统计营收、成本与毛利率百分比',
        sql_formula: `SELECT product_line AS "产品线", SUM(revenue) AS "总营收", ROUND((SUM(revenue - cost) / NULLIF(SUM(revenue), 0)) * 100, 2) AS "毛利率(%)" FROM demo_biz.sales_orders WHERE status = 'completed' GROUP BY product_line ORDER BY SUM(revenue) DESC`,
        related_tables: ['demo_biz.sales_orders'],
      },
    ];
    for (const m of metrics) {
      await pool.query(
        `INSERT INTO public.ng_metrics (id, project_id, datasource_id, name, aliases_json, category, sql_formula, description, related_tables_json, is_verified, is_active, created_by)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9::jsonb, TRUE, TRUE, $10)
         ON CONFLICT (id) DO NOTHING`,
        [m.id, projectId, dsId, m.name, JSON.stringify(m.aliases), m.category, m.sql_formula, m.description, JSON.stringify(m.related_tables), adminRow.id],
      );
    }

    const glossary = [
      { id: 'gls_rev', term: '已确认营收', synonyms: ['确认收入', '有效营收', '实收'], definition: "特指 sales_orders 表中 status = 'completed' 的 revenue 之和，不包含 pending 待验收订单。", filter_sql: "status = 'completed'" },
      { id: 'gls_margin', term: '毛利率', synonyms: ['利润率', '项目毛利'], definition: '计算口径为 (SUM(revenue) - SUM(cost)) / SUM(revenue) * 100%。', filter_sql: '' },
      { id: 'gls_capita', term: '人均产值', synonyms: ['人效', '人均创收'], definition: '事业部已确认营收除以 department_budgets.headcount。', filter_sql: '' },
    ];
    for (const g of glossary) {
      await pool.query(
        `INSERT INTO public.ng_glossary (id, project_id, term, synonyms_json, definition, filter_sql, scope, is_active, created_by)
         VALUES ($1, $2, $3, $4::jsonb, $5, $6, 'project', TRUE, $7)
         ON CONFLICT (id) DO NOTHING`,
        [g.id, projectId, g.term, JSON.stringify(g.synonyms), g.definition, g.filter_sql, adminRow.id],
      );
    }

    const examples = [
      {
        id: 'ex_region_rev',
        question: '各大区已确认营收和毛利排名是多少？',
        sql_query: `SELECT region AS "大区", COUNT(*) AS "订单数", SUM(revenue) AS "总营收", SUM(revenue - cost) AS "总毛利" FROM demo_biz.sales_orders WHERE status = 'completed' GROUP BY region ORDER BY SUM(revenue) DESC`,
        explanation: '标准大区营收排名查询（默认排除 pending 待验收订单）',
        tags: ['大区', '营收'],
      },
      {
        id: 'ex_monthly_rev',
        question: '2026年各月份的营收趋势如何？',
        sql_query: `SELECT order_month AS "月份", SUM(revenue) AS "月度营收", SUM(cost) AS "月度成本" FROM demo_biz.sales_orders WHERE status = 'completed' GROUP BY order_month ORDER BY order_month ASC`,
        explanation: '按月折线图趋势分析',
        tags: ['月度', '趋势'],
      },
      {
        id: 'ex_dept_efficiency',
        question: '各事业部预算、人数和人均产值对比',
        sql_query: `SELECT b.dept_name AS "事业部", b.headcount AS "编制人数", b.annual_budget AS "年度预算", COALESCE(SUM(o.revenue), 0) AS "已确认营收", ROUND(COALESCE(SUM(o.revenue), 0) / NULLIF(b.headcount, 0), 2) AS "人均产值" FROM demo_biz.department_budgets b LEFT JOIN demo_biz.sales_orders o ON b.dept_code = o.dept_code AND o.status = 'completed' GROUP BY b.dept_name, b.headcount, b.annual_budget ORDER BY "已确认营收" DESC`,
        explanation: '跨表 JOIN 计算事业部人效与预算对比',
        tags: ['事业部', '人效'],
      },
    ];
    for (const ex of examples) {
      await pool.query(
        `INSERT INTO public.ng_sql_examples (id, project_id, datasource_id, question, sql_query, explanation, tags_json, source, is_active, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, 'manual', TRUE, $8)
         ON CONFLICT (id) DO NOTHING`,
        [ex.id, projectId, dsId, ex.question, ex.sql_query, ex.explanation, JSON.stringify(ex.tags), adminRow.id],
      );
    }

    await pool.query(
      `INSERT INTO public.ng_memories (id, project_id, phrase, canonical_value, target_table, target_column, notes, is_active, created_by)
       VALUES
         ('mem_status', $1, '有效订单 / 已确认营收', 'completed', 'demo_biz.sales_orders', 'status', '默认过滤待验收 pending 订单', TRUE, $2),
         ('mem_east', $1, '长三角 / 上海区', '华东', 'demo_biz.sales_orders', 'region', '口语地域映射至标准大区枚举值', TRUE, $2)
       ON CONFLICT (id) DO NOTHING`,
      [projectId, adminRow.id],
    );

    const benchmarks = [
      { id: 'bm_1', question: '各大区已确认营收和毛利排名是多少？', expected_sql: examples[0].sql_query, tags: ['大区'] },
      { id: 'bm_2', question: '2026年各月份的营收趋势如何？', expected_sql: examples[1].sql_query, tags: ['趋势'] },
      { id: 'bm_3', question: '各事业部预算、人数和人均产值对比', expected_sql: examples[2].sql_query, tags: ['JOIN'] },
    ];
    for (const bm of benchmarks) {
      await pool.query(
        `INSERT INTO public.ng_benchmarks (id, project_id, datasource_id, question, expected_sql, tags_json, last_status)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, 'pending')
         ON CONFLICT (id) DO NOTHING`,
        [bm.id, projectId, dsId, bm.question, bm.expected_sql, JSON.stringify(bm.tags)],
      );
    }

    await pool.query(
      `INSERT INTO public.ng_agent_settings (project_id, system_rules, output_format, preset_questions_json, default_llm_model_id, default_embedding_model_id)
       VALUES ($1, $2, $3, $4::jsonb, 'mdl_dsh_local', 'mdl_bge_m3')
       ON CONFLICT (project_id) DO UPDATE SET preset_questions_json = EXCLUDED.preset_questions_json`,
      [
        projectId,
        '严格遵守只读 SQL 护栏，优先复用项目 MDL 指标与 Vanna 样例；问文档时必须标注 PageIndex 页码引用。',
        '先给出结论摘要，再展示关键数据表/图表或原文页码依据。',
        JSON.stringify([
          '各大区已确认营收和毛利排名是多少？',
          '2026年各月份的营收趋势如何？',
          '各事业部预算、人数和人均产值对比',
          '产品线营收与毛利率分析',
        ]),
      ],
    );

    // 7. Seed Demo PageIndex Knowledge Base & Multi-Page Documents
    const kbId = 'kb_enterprise_handbook';
    await pool.query(
      `INSERT INTO public.ng_knowledge_bases (id, project_id, name, description, parse_strategy, embedding_model_id, created_by)
       VALUES ($1, $2, '企业数据治理与产品白皮书', '基于 PageIndex 树状目录索引的制度与技术架构文档库，支持页码级溯源', 'pageindex_hybrid', 'mdl_bge_m3', $3)
       ON CONFLICT (id) DO NOTHING`,
      [kbId, projectId, adminRow.id],
    );

    const doc1Md = `# NeiGong-Data 开源企业级智能问数与文档问答架构白皮书

## 1. 核心架构与开源协议
NeiGong-Data 是 100% 开源（Apache-2.0）的企业级智能问数与 Agentic RAG 平台。
系统内核采用 DeepSeek 官方开源的 DSH (DeepSeek Harness, MIT) 与 Cordis 插件运行时，所有问数与文档检索能力均以标准 DSH Tool 方式注册并在沙箱内调度。

## 2. PageIndex 树状目录推理引擎
传统 RAG 仅依赖固定长度切片与向量相似度，容易割裂长文档的章节层级与跨页表格。
NeiGong-Data 引入 PageIndex 分层目录树思想：
- 文档解析阶段自动提取标题层级与物理页码，生成 JSON 树状目录索引；
- 问答阶段由 Agent 先浏览目录树锁定相关章节，再精准拉取原文页内容并附带 [1] 页码引用；
- 用户点击角标即可在右侧抽屉中直接核对原始页正文，实现可审计、零幻觉的知识问答。

## 3. Wren MDL 语义层与 Vanna SQL 样例学习
为解决多表 JOIN 歧义和指标口径漂移，平台内置面向业务人员的语义层工作台：
- 支持 PostgreSQL、MySQL、SQLite、DuckDB 以及 CSV/Excel 一键入库分析；
- 支持表字段中文语义注释、表间 JOIN 关系声明、MDL 指标在线校验、业务词典与消歧记忆；
- 支持对话结果一键沉淀为 Vanna SQL 样例，并内置评测题集批量回归。

## 4. OpenAPI 发布与扩展生态
每个项目可创建多个 OpenAPI 发布组并签发独立的 ngk_ 前缀 API Key，供外部 Agent、飞书/企微机器人或 MCP 网关调用。
平台通过开放扩展契约（createHost extensions）支持挂载垂直业务套件，例如人力业务套件（NeiGong-Data-HR），保持核心底座零行业耦合。`;

    const doc2Md = `# 2026 年度企业经营数据口径与差旅报销管理规范

## 1. 营收与毛利统计口径
- 已确认营收（confirmed_revenue）：仅统计订单状态为 completed 的合同金额；pending 状态代表待客户验收，不计入当期确认收入。
- 项目毛利率 = (已确认营收 - 交付成本) / 已确认营收 × 100%。
- 华东、华北、华南、西南四大事业部按季度开展预算执行率复盘，预算执行预警红线为 85%。

## 2. 差旅住宿与交通报销标准
- 一线城市（北京、上海、深圳、广州）：普通员工住宿标准上限为 650 元/晚，部门经理为 850 元/晚。
- 新一线及省会城市：普通员工住宿标准上限为 480 元/晚，部门经理为 620 元/晚。
- 交通工具：单程 4 小时以内优先选择高铁二等座；超过 4 小时可申请经济舱机票，需提前 3 天在 OA 提交审批。

## 3. 数据安全与权限分级
项目空间采用清晰的三角色权限模型：
1. 项目管理员（project_admin）：负责项目成员管理、数据源连接、语义审批与 OpenAPI 密钥签发；
2. 项目维护者（maintainer）：负责语义层配置、知识库维护与智能问数；
3. 只读成员（viewer）：仅可执行智能问数与文档检索，不可修改底座配置。`;

    const demoDocs = [
      { id: 'doc_oss_whitepaper', filename: 'NeiGong-Data-开源架构白皮书.md', content: doc1Md },
      { id: 'doc_ops_policy', filename: '2026企业经营口径与差旅规范.md', content: doc2Md },
    ];

    for (const d of demoDocs) {
      const existing = await pool.query(`SELECT id FROM public.ng_documents WHERE id = $1`, [d.id]);
      if (existing.rowCount > 0) continue;
      const buf = Buffer.from(d.content, 'utf8');
      const parsed = await parseDocument({ buffer: buf, filename: d.filename, mimeType: 'text/markdown' });
      await pool.query(
        `INSERT INTO public.ng_documents
           (id, project_id, kb_id, filename, mime_type, file_size, page_count, pages_json, tree_index_json, status, created_by)
         VALUES ($1, $2, $3, $4, 'text/markdown', $5, $6, $7::jsonb, $8::jsonb, 'ready', $9)`,
        [
          d.id,
          projectId,
          kbId,
          d.filename,
          buf.length,
          parsed.pageCount,
          JSON.stringify(parsed.pages),
          JSON.stringify(parsed.tree),
          adminRow.id,
        ],
      );
      for (const ch of parsed.chunks) {
        const kw = Array.isArray(ch.keywords) ? ch.keywords.join(' ') : String(ch.keywords || '');
        await pool.query(
          `INSERT INTO public.ng_doc_chunks (id, project_id, kb_id, document_id, page_no, chunk_index, heading, content, keywords)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [
            `chk_${d.id}_${ch.chunk_index}`,
            projectId,
            kbId,
            d.id,
            ch.page_no,
            ch.chunk_index,
            ch.heading,
            ch.content,
            kw,
          ],
        );
      }
    }

    // 8. Seed Demo OpenAPI Publish Group
    await pool.query(
      `INSERT INTO public.ng_publish_groups (id, project_id, name, description, api_key, allowed_modes_json, bound_datasource_ids_json, bound_kb_ids_json, is_enabled, created_by)
       VALUES ($1, $2, '经营分析与制度问答开放接口', '供企业内部机器人、MCP 网关及 BI 门户调用的只读 OpenAPI 发布组', 'ngk_demo_neigong_oss_2026', '["ask_data","ask_doc"]'::jsonb, $3::jsonb, $4::jsonb, TRUE, $5)
       ON CONFLICT (id) DO NOTHING`,
      [
        'pub_demo_default',
        projectId,
        JSON.stringify([dsId]),
        JSON.stringify([kbId]),
        adminRow.id,
      ],
    );

    // 9. Seed 1 Initial Conversation & LLM Usage Record
    const sessId = 'sess_demo_welcome';
    const existingSess = await pool.query(`SELECT id FROM public.ng_sessions WHERE id = $1`, [sessId]);
    if (existingSess.rowCount === 0) {
      await pool.query(
        `INSERT INTO public.ng_sessions (id, project_id, user_id, mode, title, target_id)
         VALUES ($1, $2, $3, 'ask_data', '各大区已确认营收和毛利排名', $4)`,
        [sessId, projectId, adminRow.id, dsId],
      );
      await pool.query(
        `INSERT INTO public.ng_messages (id, session_id, project_id, role, content)
         VALUES ('msg_demo_u1', $1, $2, 'user', '各大区已确认营收和毛利排名是多少？')`,
        [sessId, projectId],
      );
      const demoSql = examples[0].sql_query;
      const demoRes = await pool.query(demoSql);
      const cols = demoRes.fields.map((f) => f.name);
      const rows = demoRes.rows;
      const chartSpec = {
        type: 'bar',
        title: '总营收（按 大区）',
        xField: '大区',
        yFields: ['总营收', '总毛利'],
        data: rows.map((r) => ({ 大区: r['大区'], 总营收: Number(r['总营收']), 总毛利: Number(r['总毛利']) })),
      };
      const trace = [
        { tool: 'ng_search_schema', summary: '检索 2 张业务表与 1 条 MDL 表关系', duration_ms: 14 },
        { tool: 'ng_search_semantic_assets', summary: '命中 1 条 Vanna SQL 样例与 2 条消歧规则', duration_ms: 11 },
        { tool: 'ng_run_readonly_sql', summary: `只读 SQL 执行完成，返回 ${rows.length} 行结果`, duration_ms: 22 },
      ];
      await pool.query(
        `INSERT INTO public.ng_messages (id, session_id, project_id, role, content, sql_query, result_json, chart_json, citations_json, trace_json)
         VALUES ('msg_demo_a1', $1, $2, 'assistant', $3, $4, $5::jsonb, $6::jsonb, '[]'::jsonb, $7::jsonb)`,
        [
          sessId,
          projectId,
          `已通过 DSH 语义问数引擎完成统计（已按消歧规则过滤 pending 待验收订单）：华东大区已确认营收领先，共返回 ${rows.length} 个大区的营收与毛利排名。`,
          demoSql,
          JSON.stringify({ columns: cols, rows, rowCount: rows.length, truncated: false }),
          JSON.stringify(chartSpec),
          JSON.stringify(trace),
        ],
      );
      await pool.query(
        `INSERT INTO public.ng_llm_usage (id, project_id, user_id, session_id, model_name, operation, prompt_tokens, completion_tokens, total_tokens, latency_ms, cost_usd)
         VALUES ('usg_demo_1', $1, $2, $3, 'dsh-planner-v1', 'ask_data', 620, 240, 860, 47, 0.000430)
         ON CONFLICT (id) DO NOTHING`,
        [projectId, adminRow.id, sessId],
      );
    }

    console.log('[seed-demo] NeiGong-Data clean-room demo data seeded successfully.');
  } finally {
    await pool.end();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  seedDemoData().catch((err) => {
    console.error('[seed-demo] Failed:', err);
    process.exitCode = 1;
  });
}
