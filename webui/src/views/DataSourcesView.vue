<template>
  <div class="ng-page">
    <!-- ==================== LEVEL 1: DATASOURCES OVERVIEW ==================== -->
    <template v-if="!activeDs">
      <div class="ng-page-header">
        <div>
          <h1 class="ng-page-title">数据源</h1>
          <p class="ng-page-subtitle">接入数据库与本地表格，统一管理表语义、业务指标、SQL 样例与回归评测。</p>
        </div>
        <div class="ng-actions" v-if="canManage">
          <el-button @click="openUploadDrawer">导入 CSV / Excel</el-button>
          <el-button type="primary" @click="openDsDrawer(null)">+ 添加数据库连接</el-button>
        </div>
      </div>

      <!-- Overview Filter Bar -->
      <div class="ng-filter-bar">
        <el-input v-model="dsSearch" placeholder="搜索数据源名称、库名或说明..." clearable style="width: 280px" size="small" />
        <div class="ng-segmented">
          <button
            v-for="ft in engineFilters"
            :key="ft.value"
            class="ng-segmented-btn"
            :class="{ active: dsEngineFilter === ft.value }"
            @click="dsEngineFilter = ft.value"
          >
            {{ ft.label }}
          </button>
        </div>
      </div>

      <!-- Datasource Cards Grid -->
      <div v-if="filteredDatasources.length" class="ng-ds-grid">
        <div
          v-for="ds in filteredDatasources"
          :key="ds.id"
          class="ng-ds-card"
          @click="enterDatasource(ds)"
        >
          <div class="ng-ds-card-head">
            <div class="ng-ds-card-brand">
              <div class="ng-engine-badge">{{ engineShort(ds.db_type) }}</div>
              <div class="ng-ds-card-titles">
                <div class="ng-ds-card-name">{{ ds.name }}</div>
                <div class="ng-ds-card-conn ng-mono">
                  {{ ds.file_path ? ds.file_path.split('/').pop() : `${ds.host}:${ds.port}/${ds.database_name}` }}
                </div>
              </div>
            </div>
            <span class="ng-status-pill">
              <span class="ng-dot green"></span>
              已连接
            </span>
          </div>

          <p class="ng-ds-card-desc">{{ ds.description || '只读只查分析数据源，支持语义建模与自然语言问数。' }}</p>

          <!-- Real Asset Coverage Strip -->
          <div class="ng-ds-stats">
            <div class="ng-ds-stat">
              <span class="ng-ds-stat-val">{{ ds.enabled_table_count ?? ds.table_count ?? 0 }}/{{ ds.table_count ?? 0 }}</span>
              <span class="ng-ds-stat-lbl">AI 可见表</span>
            </div>
            <div class="ng-ds-stat">
              <span class="ng-ds-stat-val">{{ ds.relation_count ?? 0 }}</span>
              <span class="ng-ds-stat-lbl">表关系</span>
            </div>
            <div class="ng-ds-stat">
              <span class="ng-ds-stat-val">{{ ds.metric_count ?? 0 }}</span>
              <span class="ng-ds-stat-lbl">业务指标</span>
            </div>
            <div class="ng-ds-stat">
              <span class="ng-ds-stat-val">{{ ds.example_count ?? 0 }}</span>
              <span class="ng-ds-stat-lbl">SQL 样例</span>
            </div>
          </div>

          <div class="ng-ds-card-foot" @click.stop>
            <span class="ng-ds-sync-time">最近同步：{{ formatTime(ds.last_synced_at || ds.created_at) }}</span>
            <div class="ng-ds-card-ops">
              <button v-if="canManage" class="ng-ghost-btn" @click="openDsDrawer(ds)">连接设置</button>
              <button v-if="canManage" class="ng-ghost-btn" :disabled="syncingId === ds.id" @click="syncMetadata(ds)">{{ syncingId === ds.id ? '同步中...' : '同步' }}</button>
              <button class="ng-ghost-btn ng-ghost-btn--bordered" @click="enterDatasource(ds)">进入建模 →</button>
            </div>
          </div>
        </div>
      </div>

      <div v-else class="ng-panel ng-empty">
        <div style="font-weight: 600; color: var(--ng-ink); margin-bottom: 6px">暂无匹配的数据源</div>
        <div>点击右上角「添加数据库连接」或「导入 CSV / Excel」开始接入数据。</div>
      </div>
    </template>

    <!-- ==================== LEVEL 2: SINGLE DATASOURCE MODELING WORKBENCH ==================== -->
    <template v-else>
      <!-- Drill-Down Header Bar -->
      <div class="ng-drill-head">
        <div class="ng-drill-left">
          <button class="ng-back-btn" @click="exitDatasource">← 数据源列表</button>
          <span class="ng-drill-sep">/</span>
          <div class="ng-engine-badge sm">{{ engineShort(activeDs.db_type) }}</div>
          <el-select
            :model-value="activeDs.id"
            size="small"
            style="width: 240px"
            @change="switchActiveDsById"
          >
            <el-option v-for="d in datasources" :key="d.id" :label="d.name" :value="d.id" />
          </el-select>
          <span class="ng-ds-card-conn ng-mono">
            {{ activeDs.file_path ? activeDs.file_path.split('/').pop() : `${activeDs.host}:${activeDs.port}/${activeDs.database_name}` }}
          </span>
        </div>

        <div class="ng-actions" v-if="canManage">
          <el-button size="small" @click="openDsDrawer(activeDs)">连接设置</el-button>
          <el-button size="small" :loading="syncingId === activeDs.id" @click="syncMetadata(activeDs)">同步元数据</el-button>
          <el-button size="small" type="danger" plain @click="deleteDs(activeDs)">删除</el-button>
        </div>
      </div>

      <!-- Full-Width Underline Tabs -->
      <div class="ng-tabs">
        <button class="ng-tab" :class="{ active: rightTab === 'tables' }" @click="rightTab = 'tables'">
          表与字段 <span class="ng-tab-count">{{ tables.length }}</span>
        </button>
        <button class="ng-tab" :class="{ active: rightTab === 'relations' }" @click="rightTab = 'relations'">
          表关系 MDL <span class="ng-tab-count">{{ relations.length }}</span>
        </button>
        <button class="ng-tab" :class="{ active: rightTab === 'metrics' }" @click="rightTab = 'metrics'">
          业务指标 <span class="ng-tab-count">{{ metrics.length }}</span>
        </button>
        <button class="ng-tab" :class="{ active: rightTab === 'examples' }" @click="rightTab = 'examples'">
          SQL 样例 <span class="ng-tab-count">{{ examples.length }}</span>
        </button>
        <button class="ng-tab" :class="{ active: rightTab === 'glossary' }" @click="rightTab = 'glossary'">
          词典与消歧 <span class="ng-tab-count">{{ glossary.length + memories.length }}</span>
        </button>
        <button class="ng-tab" :class="{ active: rightTab === 'benchmarks' }" @click="rightTab = 'benchmarks'">
          评测题集 <span class="ng-tab-count">{{ benchmarks.length }}</span>
        </button>
        <button class="ng-tab" :class="{ active: rightTab === 'console' }" @click="rightTab = 'console'">
          SQL 控制台
        </button>
      </div>

      <!-- Tab 1: Tables & Columns (Crafted Structured List Card) -->
      <div v-if="rightTab === 'tables'" class="ng-card">
        <div class="ng-card-head">
          <div class="ng-toolbar-left">
            <div class="ng-inline-search">
              <el-icon><Search /></el-icon>
              <input v-model="tableSearch" placeholder="筛选表名或中文业务名..." />
            </div>
            <div class="ng-segmented">
              <button class="ng-segmented-btn" :class="{ active: tableStateFilter === 'all' }" @click="tableStateFilter = 'all'">全部 ({{ tables.length }})</button>
              <button class="ng-segmented-btn" :class="{ active: tableStateFilter === 'enabled' }" @click="tableStateFilter = 'enabled'">AI 可见 ({{ tables.filter(t => t.is_enabled !== false).length }})</button>
              <button class="ng-segmented-btn" :class="{ active: tableStateFilter === 'disabled' }" @click="tableStateFilter = 'disabled'">已隐藏 ({{ tables.filter(t => t.is_enabled === false).length }})</button>
            </div>
          </div>
          <span class="ng-toolbar-desc">关闭「AI 可见」可屏蔽日志表或临时表</span>
        </div>

        <div v-if="!filteredTables.length" class="ng-empty">当前筛选条件下暂无物理表</div>
        <div v-else class="ng-list">
          <div v-for="row in filteredTables" :key="row.id" class="ng-list-row">
            <div class="ng-row-id">
              <el-switch
                :model-value="row.is_enabled !== false"
                size="small"
                :disabled="!canManage"
                @change="(val) => toggleTableEnabled(row, val)"
              />
              <div class="ng-row-text">
                <div class="ng-row-title">
                  <code class="ng-mono">{{ row.schema_name }}.{{ row.table_name }}</code>
                  <span v-if="row.display_name" class="ng-chip">{{ row.display_name }}</span>
                </div>
                <div class="ng-row-sub">
                  <span>{{ row.description || '点击右侧补充字段中文说明与样本核对' }}</span>
                </div>
              </div>
            </div>
            <div class="ng-row-meta">
              <span v-if="row.rls_column" class="ng-chip ng-chip--green" title="已启用基于内功台 ee_jwt 的 SQL 级行级安全隔离">
                <span class="ng-dot green"></span>RLS: {{ row.rls_column }} ← {{ row.rls_claim || 'dept' }}
              </span>
              <span class="ng-chip ng-mono">{{ (row.columns_json || []).length }} 列 · {{ row.row_count ?? 0 }} 行</span>
              <button class="ng-ghost-btn ng-ghost-btn--bordered" @click="openTableEditor(row, 'schema')">
                {{ canManage ? '标注与预览 →' : '查看与预览 →' }}
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- Tab 2: MDL Table Relations -->
      <div v-else-if="rightTab === 'relations'" class="ng-stack-lg">
        <div v-if="canManage" class="ng-card">
          <div class="ng-card-head"><span class="ng-card-head-title">建立 MDL 表间关联（自动注入跨表 JOIN 上下文）</span></div>
          <div class="ng-card-body">
            <div class="ng-rel-builder">
              <el-select v-model="relForm.from_table" size="small" placeholder="选择左表" style="width: 200px" @change="relForm.from_column = ''">
                <el-option v-for="t in tableOptions" :key="t.full" :label="t.label" :value="t.full" />
              </el-select>
              <el-select v-model="relForm.from_column" size="small" placeholder="左表字段" style="width: 140px" :disabled="!relForm.from_table">
                <el-option v-for="c in columnsOfTable(relForm.from_table)" :key="c.name" :label="c.display_name ? `${c.name} (${c.display_name})` : c.name" :value="c.name" />
              </el-select>
              <el-select v-model="relForm.join_type" size="small" style="width: 78px">
                <el-option label="N:1" value="N:1" />
                <el-option label="1:N" value="1:N" />
                <el-option label="1:1" value="1:1" />
              </el-select>
              <el-select v-model="relForm.to_table" size="small" placeholder="选择右表" style="width: 200px" @change="relForm.to_column = ''">
                <el-option v-for="t in tableOptions" :key="t.full" :label="t.label" :value="t.full" />
              </el-select>
              <el-select v-model="relForm.to_column" size="small" placeholder="右表字段" style="width: 140px" :disabled="!relForm.to_table">
                <el-option v-for="c in columnsOfTable(relForm.to_table)" :key="c.name" :label="c.display_name ? `${c.name} (${c.display_name})` : c.name" :value="c.name" />
              </el-select>
              <el-input v-model="relForm.description" size="small" placeholder="关联说明（可选）" style="width: 180px" />
              <el-button type="primary" size="small" @click="addRelation">+ 建立关联</el-button>
            </div>
          </div>
        </div>

        <div class="ng-card">
          <div class="ng-card-head"><span class="ng-card-head-title">已配置关联 <span class="ng-chip">{{ relations.length }}</span></span></div>
          <div v-if="!relations.length" class="ng-empty">暂未定义表间关联</div>
          <div v-else class="ng-list">
            <div v-for="row in relations" :key="row.id" class="ng-list-row">
              <div class="ng-row-id">
                <div class="ng-row-text">
                  <div class="ng-row-title" style="flex-wrap: wrap">
                    <code class="ng-inline-code">{{ row.from_table }}.{{ row.from_column }}</code>
                    <span class="ng-chip ng-chip--dark">{{ row.join_type }}</span>
                    <code class="ng-inline-code">{{ row.to_table }}.{{ row.to_column }}</code>
                  </div>
                  <div v-if="row.description" class="ng-row-sub">{{ row.description }}</div>
                </div>
              </div>
              <button v-if="canManage" class="ng-ghost-btn ng-ghost-btn--danger" @click="deleteRelation(row)">删除</button>
            </div>
          </div>
        </div>
      </div>

      <!-- Tab 3: MDL Metrics (Crafted Structured List Card) -->
      <div v-else-if="rightTab === 'metrics'" class="ng-card">
        <div class="ng-card-head">
          <span class="ng-card-head-title">标准业务指标 <span class="ng-chip">{{ metrics.length }}</span></span>
          <el-button v-if="canManage" type="primary" size="small" @click="openNewMetric()">+ 新增指标</el-button>
        </div>
        <div v-if="!metrics.length" class="ng-empty">当前数据源暂无业务指标</div>
        <div v-else class="ng-list">
          <div v-for="row in metrics" :key="row.id" class="ng-list-row">
            <div class="ng-row-id">
              <div class="ng-row-text">
                <div class="ng-row-title">
                  <span>{{ row.name }}</span>
                  <span v-if="row.category" class="ng-chip">{{ row.category }}</span>
                  <span class="ng-chip" :class="row.is_verified ? 'ng-chip--green' : 'ng-chip--amber'">
                    <span class="ng-dot" :class="row.is_verified ? 'green' : 'amber'"></span>
                    {{ row.is_verified ? '已校验' : '待校验' }}
                  </span>
                </div>
                <div class="ng-row-sub">{{ row.description || row.sql_formula }}</div>
              </div>
            </div>
            <div class="ng-row-actions">
              <button class="ng-ghost-btn" @click="openSqlInConsole(row.sql_formula)">去控制台</button>
              <el-button v-if="canManage" size="small" :loading="verifyingId === row.id" @click="verifyMetric(row)">在线校验</el-button>
              <button v-if="canManage" class="ng-ghost-btn ng-ghost-btn--danger" @click="deleteSemantic('metrics', row.id)">删除</button>
            </div>
          </div>
        </div>
      </div>

      <!-- Tab 4: Vanna SQL Examples -->
      <div v-else-if="rightTab === 'examples'">
        <div class="ng-toolbar">
          <span class="ng-toolbar-desc">Few-Shot 标准问答 SQL 样例，支持从智能问答或 SQL 控制台一键沉淀。</span>
          <el-button v-if="canManage" type="primary" size="small" @click="openNewExample()">+ 新增样例</el-button>
        </div>
        <div class="ng-card-stack">
          <div v-for="ex in examples" :key="ex.id" class="ng-card">
            <div class="ng-card-head">
              <div class="ng-example-title-row">
                <strong style="font-size: 13.5px">{{ ex.question }}</strong>
                <span class="ng-chip" :class="ex.source === 'chat' ? 'ng-chip--blue' : ''">{{ ex.source === 'chat' ? '对话沉淀' : '手工录入' }}</span>
              </div>
              <div class="ng-row-actions">
                <button class="ng-ghost-btn ng-ghost-btn--bordered" @click="openSqlInConsole(ex.sql_query)">在控制台运行</button>
                <button v-if="canManage" class="ng-ghost-btn ng-ghost-btn--danger" @click="deleteSemantic('examples', ex.id)">删除</button>
              </div>
            </div>
            <div class="ng-card-body">
              <div v-if="ex.explanation" class="ng-example-desc" style="margin-bottom: 10px">{{ ex.explanation }}</div>
              <pre class="ng-code-block">{{ ex.sql_query }}</pre>
            </div>
          </div>
          <div v-if="!examples.length" class="ng-card ng-empty">当前数据源暂无 SQL 样例</div>
        </div>
      </div>

      <!-- Tab 5: Glossary & Disambiguation (Crafted Structured List Cards) -->
      <div v-else-if="rightTab === 'glossary'" class="ng-stack-lg">
        <div class="ng-card">
          <div class="ng-card-head">
            <div class="ng-card-head-title">
              <span>业务词典与同义词</span>
              <span class="ng-chip">{{ glossary.length }}</span>
              <span class="ng-chip ng-chip--blue">项目内多数据源共享</span>
            </div>
            <el-button v-if="canManage" type="primary" size="small" @click="glossaryDialog = true">+ 新增词条</el-button>
          </div>
          <div v-if="!glossary.length" class="ng-empty">暂未维护业务词典</div>
          <div v-else class="ng-list">
            <div v-for="row in glossary" :key="row.id" class="ng-list-row">
              <div class="ng-row-id">
                <div class="ng-row-text">
                  <div class="ng-row-title" style="flex-wrap: wrap">
                    <span>{{ row.term }}</span>
                    <span v-for="s in (row.synonyms_json || [])" :key="s" class="ng-chip">{{ s }}</span>
                    <code v-if="row.filter_sql" class="ng-inline-code">{{ row.filter_sql }}</code>
                  </div>
                  <div class="ng-row-sub">{{ row.definition }}</div>
                </div>
              </div>
              <button v-if="canManage" class="ng-ghost-btn ng-ghost-btn--danger" @click="deleteSemantic('glossary', row.id)">删除</button>
            </div>
          </div>
        </div>

        <div class="ng-card">
          <div class="ng-card-head">
            <div class="ng-card-head-title">
              <span>口语消歧与字段枚举记忆</span>
              <span class="ng-chip">{{ memories.length }}</span>
            </div>
            <el-button v-if="canManage" size="small" @click="memoryDialog = true">+ 新增记忆</el-button>
          </div>
          <div v-if="!memories.length" class="ng-empty">暂未沉淀消歧记忆</div>
          <div v-else class="ng-list">
            <div v-for="row in memories" :key="row.id" class="ng-list-row">
              <div class="ng-row-id">
                <div class="ng-row-text">
                  <div class="ng-row-title" style="flex-wrap: wrap">
                    <span>“{{ row.phrase }}”</span>
                    <span style="color: var(--ng-ink-faint)">→</span>
                    <span class="ng-chip ng-chip--dark">{{ row.canonical_value }}</span>
                    <code v-if="row.target_table || row.target_column" class="ng-inline-code">{{ row.target_table }}.{{ row.target_column }}</code>
                  </div>
                  <div v-if="row.notes" class="ng-row-sub">{{ row.notes }}</div>
                </div>
              </div>
              <button v-if="canManage" class="ng-ghost-btn ng-ghost-btn--danger" @click="deleteSemantic('memories', row.id)">删除</button>
            </div>
          </div>
        </div>
      </div>

      <!-- Tab 6: Benchmarks (Crafted Structured List Card) -->
      <div v-else-if="rightTab === 'benchmarks'" class="ng-card">
        <div class="ng-card-head">
          <div class="ng-card-head-title">
            <span>问数回归评测题集</span>
            <span class="ng-chip">{{ benchmarks.length }}</span>
            <span v-if="benchmarkSummary" class="ng-chip ng-chip--green">
              <span class="ng-dot green"></span>
              通过率 {{ Math.round(benchmarkSummary.pass_rate * 100) }}%（{{ benchmarkSummary.passed }}/{{ benchmarkSummary.total }}）
            </span>
            <span v-if="benchmarkSummary?.avg_latency_ms != null" class="ng-chip ng-mono">
              均耗时 {{ benchmarkSummary.avg_latency_ms }} ms · 总计 {{ benchmarkSummary.total_duration_ms }} ms
            </span>
          </div>
          <div class="ng-actions">
            <el-button v-if="canManage" size="small" @click="benchmarkDialog = true">+ 新增评测题</el-button>
            <el-button v-if="canManage" type="primary" size="small" :loading="runningBenchmarks" @click="runBenchmarks">一键批量评测</el-button>
          </div>
        </div>
        <div v-if="!benchmarks.length" class="ng-empty">当前数据源暂无回归评测题</div>
        <div v-else class="ng-list">
          <div v-for="row in benchmarks" :key="row.id" class="ng-list-row">
            <div class="ng-row-id">
              <div class="ng-row-text">
                <div class="ng-row-title" style="flex-wrap: wrap">
                  <span>{{ row.question }}</span>
                  <span class="ng-chip" :class="row.last_status === 'passed' ? 'ng-chip--green' : row.last_status === 'failed' ? 'ng-chip--red' : 'ng-chip--amber'">
                    <span class="ng-dot" :class="row.last_status === 'passed' ? 'green' : row.last_status === 'failed' ? 'red' : 'amber'"></span>
                    {{ row.last_status === 'passed' ? '通过' : row.last_status === 'failed' ? '失败' : '未运行' }}
                  </span>
                  <span v-if="row.last_score != null" class="ng-chip ng-mono">{{ Math.round(row.last_score * 100) }}%</span>
                  <span v-if="row.last_run_at" class="ng-chip ng-mono">{{ String(row.last_run_at).replace('T', ' ').slice(0, 16) }}</span>
                </div>
                <div v-if="row.last_sql" class="ng-row-sub ng-mono">{{ row.last_sql }}</div>
              </div>
            </div>
            <div class="ng-row-actions">
              <button v-if="row.last_sql" class="ng-ghost-btn ng-ghost-btn--bordered" @click="openSqlInConsole(row.last_sql)">在控制台复现</button>
              <button v-if="canManage" class="ng-ghost-btn ng-ghost-btn--danger" @click="deleteSemantic('benchmarks', row.id)">删除</button>
            </div>
          </div>
        </div>
      </div>

      <!-- Tab 7: Closed-Loop Read-Only SQL Console -->
      <div v-else class="ng-panel">
        <!-- Quick Clickable Schema Chips -->
        <div v-if="tables.length" class="ng-cheatsheet">
          <span class="ng-cheatsheet-lbl">快速插入表查询：</span>
          <button
            v-for="t in tables"
            :key="t.id"
            class="ng-table-chip ng-mono"
            @click="insertTableSelect(t)"
          >
            {{ t.schema_name }}.{{ t.table_name }}
          </button>
        </div>

        <el-input
          v-model="consoleSql"
          type="textarea"
          :rows="6"
          placeholder="输入 SELECT / WITH / EXPLAIN 只读查询语句..."
          class="ng-mono"
        />
        <div class="ng-toolbar" style="margin-top: 12px; margin-bottom: 0">
          <span class="ng-toolbar-desc">只读安全护栏已启用 · 单次最多返回 500 行</span>
          <div class="ng-actions">
            <el-button type="primary" size="small" :loading="runningSql" @click="runConsoleSql">运行 SQL</el-button>
          </div>
        </div>
        <div v-if="consoleError" class="ng-error-box">{{ consoleError }}</div>

        <div v-if="consoleResult" style="margin-top: 18px">
          <div class="ng-toolbar" style="margin-bottom: 10px">
            <span class="ng-toolbar-desc">
              返回 <strong>{{ consoleResult.row_count ?? consoleResult.rowCount ?? consoleResult.rows?.length ?? 0 }}</strong> 行（耗时 {{ consoleResult.duration_ms ?? consoleResult.durationMs ?? 0 }} ms）
            </span>
            <div class="ng-actions">
              <el-button v-if="canManage" size="small" @click="openNewMetric(consoleSql)">+ 存为业务指标</el-button>
              <el-button v-if="canManage" size="small" @click="openNewExample(consoleSql)">+ 存为 SQL 样例</el-button>
              <el-button size="small" @click="exportConsoleCsv">导出 CSV</el-button>
            </div>
          </div>
          <el-table :data="consoleResult.rows.slice(0, 100)" size="small" max-height="320">
            <el-table-column v-for="col in consoleResult.columns" :key="col" :prop="col" :label="col" min-width="120" show-overflow-tooltip />
          </el-table>
        </div>
      </div>
    </template>

    <!-- ==================== SLIDE-OVER SHEET: CREATE / EDIT DATABASE CONNECTION ==================== -->
    <el-drawer
      v-model="dsDrawer.visible"
      :title="dsDrawer.editingId ? '编辑数据库连接' : '添加数据库连接'"
      size="540px"
      append-to-body
    >
      <el-form :model="dsForm" label-position="top">
        <el-form-item label="选择数据库引擎" required>
          <div class="ng-engine-grid">
            <button
              v-for="eng in dbEngines"
              :key="eng.type"
              type="button"
              class="ng-engine-card"
              :class="{ active: dsForm.db_type === eng.type }"
              :disabled="Boolean(dsDrawer.editingId)"
              @click="pickEngine(eng)"
            >
              <div class="ng-engine-badge sm">{{ eng.short }}</div>
              <div>
                <div class="ng-engine-card-name">{{ eng.label }}</div>
                <div class="ng-engine-card-sub">{{ eng.desc }}</div>
              </div>
            </button>
          </div>
        </el-form-item>

        <el-form-item label="数据源名称" required>
          <el-input v-model="dsForm.name" placeholder="例如：生产经营分析库（PostgreSQL）" />
        </el-form-item>

        <template v-if="dsForm.db_type === 'sqlite' || dsForm.db_type === 'duckdb'">
          <el-form-item label="服务器本地文件路径" required>
            <el-input v-model="dsForm.file_path" placeholder="/path/to/analytics.sqlite" />
          </el-form-item>
        </template>
        <template v-else>
          <div style="display: grid; grid-template-columns: 2fr 1fr; gap: 10px">
            <el-form-item label="主机地址" required><el-input v-model="dsForm.host" placeholder="127.0.0.1" /></el-form-item>
            <el-form-item label="端口" required><el-input-number v-model="dsForm.port" :min="1" :max="65535" style="width: 100%" /></el-form-item>
          </div>
          <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 10px">
            <el-form-item label="数据库名" required><el-input v-model="dsForm.database_name" /></el-form-item>
            <el-form-item label="用户名"><el-input v-model="dsForm.username" /></el-form-item>
          </div>
          <el-form-item :label="dsDrawer.editingId ? '密码（留空则保持原密码不变）' : '密码'">
            <el-input v-model="dsForm.password" type="password" show-password />
          </el-form-item>
        </template>

        <el-form-item label="业务用途说明">
          <el-input v-model="dsForm.description" type="textarea" :rows="2" placeholder="简述库内核心业务表范围" />
        </el-form-item>

        <!-- Inline Live Connection Test Feedback Banner -->
        <div v-if="connTestBanner.text" class="ng-conn-banner" :class="connTestBanner.ok ? 'ok' : 'err'">
          <span class="ng-dot" :class="connTestBanner.ok ? 'green' : 'red'"></span>
          <span>{{ connTestBanner.text }}</span>
        </div>

        <div class="ng-sheet-footer">
          <el-button :loading="testingConn" @click="testDsConn">测试连通性</el-button>
          <div class="ng-actions">
            <el-button @click="dsDrawer.visible = false">取消</el-button>
            <el-button type="primary" :loading="savingDs" @click="submitDs">
              {{ dsDrawer.editingId ? '保存修改' : '保存并自动同步表' }}
            </el-button>
          </div>
        </div>
      </el-form>
    </el-drawer>

    <!-- ==================== SLIDE-OVER SHEET: CSV / EXCEL DRAG-DROP IMPORT ==================== -->
    <el-drawer v-model="uploadDrawer.visible" title="导入 CSV / Excel 自动建库（SQLite）" size="560px" append-to-body>
      <el-form label-position="top">
        <el-form-item label="数据源名称（留空则使用文件名）">
          <el-input v-model="uploadDrawer.name" placeholder="例如：2026 Q2 部门绩效表" />
        </el-form-item>

        <div
          class="ng-dropzone"
          :class="{ dragover: uploadDrawer.dragover }"
          @dragover.prevent="uploadDrawer.dragover = true"
          @dragleave.prevent="uploadDrawer.dragover = false"
          @drop.prevent="handleFileDrop"
          @click="$refs.csvFileInput.click()"
        >
          <input ref="csvFileInput" type="file" accept=".csv,.xlsx,.xls" style="display: none" @change="onFileSelect" />
          <div class="ng-dropzone-title">{{ uploadDrawer.file ? uploadDrawer.file.name : '拖拽 CSV / Excel 到此处，或点击选择文件' }}</div>
          <div class="ng-dropzone-sub">
            {{ uploadDrawer.file ? `${(uploadDrawer.file.size / 1024).toFixed(1)} KB · 点击可重新选择` : '支持 .csv / .xlsx / .xls，自动推断列名并生成只读 SQLite 分析库' }}
          </div>
        </div>

        <!-- Instant CSV First-5-Rows Preview -->
        <div v-if="uploadDrawer.previewRows.length" style="margin-top: 16px">
          <div class="ng-sub-label">数据预览（前 {{ uploadDrawer.previewRows.length }} 行）</div>
          <el-table :data="uploadDrawer.previewRows" size="small" max-height="220">
            <el-table-column v-for="c in uploadDrawer.previewCols" :key="c" :prop="c" :label="c" min-width="100" show-overflow-tooltip />
          </el-table>
        </div>

        <div class="ng-sheet-footer" style="margin-top: 20px">
          <span></span>
          <div class="ng-actions">
            <el-button @click="uploadDrawer.visible = false">取消</el-button>
            <el-button type="primary" :loading="uploadDrawer.uploading" :disabled="!uploadDrawer.file" @click="submitUpload">
              导入并进入建模
            </el-button>
          </div>
        </div>
      </el-form>
    </el-drawer>

    <!-- ==================== SLIDE-OVER SHEET: TABLE SEMANTICS + LIVE 10-ROW PREVIEW ==================== -->
    <el-drawer v-model="tableDrawer.visible" :title="`表语义与脱敏治理 · ${tableDrawer.tableName}`" size="820px" append-to-body>
      <div class="ng-tabs" style="margin-top: -6px">
        <button class="ng-tab" :class="{ active: tableDrawer.tab === 'schema' }" @click="tableDrawer.tab = 'schema'">
          字段语义标注 <span class="ng-tab-count">{{ tableDrawer.columns.length }}</span>
        </button>
        <button class="ng-tab" :class="{ active: tableDrawer.tab === 'preview' }" @click="loadTablePreview">
          样本数据预览（前 10 行）
        </button>
      </div>

      <template v-if="tableDrawer.tab === 'schema'">
        <el-form label-position="top" size="small">
          <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px">
            <el-form-item label="中文业务表名">
              <el-input v-model="tableDrawer.display_name" :disabled="!canManage" placeholder="例如：销售订单明细表" />
            </el-form-item>
            <el-form-item label="主时间列（用于趋势分析）">
              <el-select v-model="tableDrawer.primary_time_column" clearable style="width: 100%" :disabled="!canManage" placeholder="选择日期/月份列">
                <el-option v-for="c in tableDrawer.columns" :key="c.name" :label="c.name" :value="c.name" />
              </el-select>
            </el-form-item>
          </div>
          <el-form-item label="表业务说明（自动注入 DSH Agent 语义上下文）">
            <el-input v-model="tableDrawer.description" type="textarea" :rows="2" :disabled="!canManage" />
          </el-form-item>

          <div class="ng-rls-box">
            <div class="ng-rls-head">
              <div>
                <div class="ng-rls-title">行级安全隔离（Row-Level Security · ee_jwt 实名保权）</div>
                <div class="ng-rls-desc">通过内功台 ee_jwt 调用时，在 SQL 子查询层自动注入行级过滤，缺失身份属性时强制 Fail-Closed 拦截。</div>
              </div>
              <span class="ng-chip" :class="tableDrawer.rls_column ? 'ng-chip--green' : ''">
                <span class="ng-dot" :class="tableDrawer.rls_column ? 'green' : ''"></span>
                {{ tableDrawer.rls_column ? '已启用' : '未启用' }}
              </span>
            </div>
            <div class="ng-rls-grid">
              <el-form-item label="行级隔离字段（物理列）" style="margin-bottom: 0">
                <el-select v-model="tableDrawer.rls_column" clearable style="width: 100%" :disabled="!canManage" placeholder="不启用行级隔离">
                  <el-option
                    v-for="c in tableDrawer.columns"
                    :key="c.name"
                    :label="c.display_name ? `${c.name} (${c.display_name})` : c.name"
                    :value="c.name"
                  />
                </el-select>
              </el-form-item>
              <el-form-item label="绑定 ee_jwt 身份属性" style="margin-bottom: 0">
                <el-select v-model="tableDrawer.rls_claim" style="width: 100%" :disabled="!canManage || !tableDrawer.rls_column">
                  <el-option label="所属部门 (dept)" value="dept" />
                  <el-option label="员工账号 (username)" value="username" />
                  <el-option label="企业邮箱 (email)" value="email" />
                  <el-option label="用户唯一标识 (sub)" value="sub" />
                </el-select>
              </el-form-item>
              <el-form-item label="管理员豁免（查看全量）" style="margin-bottom: 0">
                <div style="display: flex; align-items: center; height: 24px; gap: 8px">
                  <el-switch v-model="tableDrawer.rls_bypass_admin" size="small" :disabled="!canManage || !tableDrawer.rls_column" />
                  <span style="font-size: 12px; color: var(--ng-ink-muted)">{{ tableDrawer.rls_bypass_admin ? '允许管理员查看全量' : '管理员同样受限' }}</span>
                </div>
              </el-form-item>
            </div>
          </div>
        </el-form>

        <div class="ng-toolbar" style="margin-top: 6px">
          <span class="ng-toolbar-desc">字段列表（共 {{ tableDrawer.columns.length }} 列）</span>
          <el-button v-if="canManage" size="small" @click="autoFillChineseSemantics">智能补全空白中文名</el-button>
        </div>

        <el-table :data="tableDrawer.columns" size="small">
          <el-table-column prop="name" label="物理列名" width="130">
            <template #default="{ row }"><span class="ng-mono" style="font-size: 12px">{{ row.name }}</span></template>
          </el-table-column>
          <el-table-column prop="data_type" label="类型" width="98" />
          <el-table-column label="中文名" min-width="125">
            <template #default="{ row }"><el-input v-model="row.display_name" size="small" :disabled="!canManage" /></template>
          </el-table-column>
          <el-table-column label="脱敏规则" width="142">
            <template #default="{ row }">
              <el-select v-model="row.mask_rule" size="small" style="width: 100%" :disabled="!canManage" placeholder="明文">
                <el-option label="明文可见" value="none" />
                <el-option label="手机号掩码" value="phone" />
                <el-option label="证件号掩码" value="id_card" />
                <el-option label="姓名脱敏" value="name" />
                <el-option label="邮箱掩码" value="email" />
                <el-option label="仅聚合·禁明细" value="hide_detail" />
              </el-select>
            </template>
          </el-table-column>
          <el-table-column label="口径与枚举说明" min-width="165">
            <template #default="{ row }"><el-input v-model="row.description" size="small" :disabled="!canManage" /></template>
          </el-table-column>
        </el-table>

        <div v-if="canManage" class="ng-sheet-footer">
          <span></span>
          <div class="ng-actions">
            <el-button @click="tableDrawer.visible = false">取消</el-button>
            <el-button type="primary" :loading="savingTable" @click="saveTableSemantics">保存语义标注</el-button>
          </div>
        </div>
      </template>

      <template v-else>
        <div v-if="tableDrawer.previewLoading" class="ng-empty">正在读取前 10 行真实样本数据...</div>
        <div v-else-if="tableDrawer.previewError" class="ng-error-box">{{ tableDrawer.previewError }}</div>
        <div v-else-if="tableDrawer.preview">
          <div class="ng-toolbar-desc" style="margin-bottom: 10px">
            已抽样 {{ tableDrawer.preview.rows?.length || 0 }} 行（耗时 {{ tableDrawer.preview.duration_ms ?? 0 }} ms）· 可对照真实枚举值填写字段注释
          </div>
          <el-table :data="tableDrawer.preview.rows || []" size="small" max-height="460">
            <el-table-column v-for="c in (tableDrawer.preview.columns || [])" :key="c" :prop="c" :label="c" min-width="115" show-overflow-tooltip />
          </el-table>
        </div>
      </template>
    </el-drawer>

    <!-- Metric Verify & Create Modals -->
    <el-dialog v-model="verifyModal.visible" :title="`指标试跑验证通过 · ${verifyModal.name}`" width="680px" append-to-body>
      <div class="ng-toolbar-desc" style="margin-bottom: 10px">
        返回 {{ verifyModal.result?.row_count ?? verifyModal.result?.rowCount ?? verifyModal.result?.rows?.length ?? 0 }} 行（耗时 {{ verifyModal.result?.duration_ms ?? verifyModal.result?.durationMs ?? 0 }} ms）
      </div>
      <el-table :data="(verifyModal.result?.rows || []).slice(0, 20)" size="small" max-height="280">
        <el-table-column v-for="c in (verifyModal.result?.columns || [])" :key="c" :prop="c" :label="c" min-width="110" />
      </el-table>
    </el-dialog>

    <el-dialog v-model="metricDialog" :title="`新增业务指标 · ${activeDs?.name || ''}`" width="520px" append-to-body>
      <el-form :model="newMetric" label-position="top">
        <el-form-item label="指标名称" required><el-input v-model="newMetric.name" /></el-form-item>
        <el-form-item label="分类"><el-input v-model="newMetric.category" /></el-form-item>
        <el-form-item label="SQL 计算口径" required><el-input v-model="newMetric.sql_formula" type="textarea" :rows="4" class="ng-mono" /></el-form-item>
        <el-form-item label="口径说明"><el-input v-model="newMetric.description" /></el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="metricDialog = false">取消</el-button>
        <el-button type="primary" @click="createMetric">创建指标</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="exampleDialog" :title="`新增 SQL 样例 · ${activeDs?.name || ''}`" width="520px" append-to-body>
      <el-form :model="newExample" label-position="top">
        <el-form-item label="自然语言问题" required><el-input v-model="newExample.question" /></el-form-item>
        <el-form-item label="标准 SQL" required><el-input v-model="newExample.sql_query" type="textarea" :rows="4" class="ng-mono" /></el-form-item>
        <el-form-item label="说明"><el-input v-model="newExample.explanation" /></el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="exampleDialog = false">取消</el-button>
        <el-button type="primary" @click="createExample">保存样例</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="glossaryDialog" title="新增业务词典" width="480px" append-to-body>
      <el-form :model="newGlossary" label-position="top">
        <el-form-item label="标准术语" required><el-input v-model="newGlossary.term" /></el-form-item>
        <el-form-item label="同义词（逗号分隔）"><el-input v-model="newGlossary.synonymsText" placeholder="实收, 确认收入" /></el-form-item>
        <el-form-item label="业务定义"><el-input v-model="newGlossary.definition" type="textarea" :rows="3" /></el-form-item>
        <el-form-item label="默认过滤 SQL（可选）"><el-input v-model="newGlossary.filter_sql" placeholder="status = 'completed'" /></el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="glossaryDialog = false">取消</el-button>
        <el-button type="primary" @click="createGlossary">创建</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="memoryDialog" title="新增消歧记忆" width="480px" append-to-body>
      <el-form :model="newMemory" label-position="top">
        <el-form-item label="口语表达" required><el-input v-model="newMemory.phrase" placeholder="如：长三角" /></el-form-item>
        <el-form-item label="标准映射值" required><el-input v-model="newMemory.canonical_value" placeholder="如：华东" /></el-form-item>
        <el-form-item label="目标表"><el-input v-model="newMemory.target_table" /></el-form-item>
        <el-form-item label="目标列"><el-input v-model="newMemory.target_column" /></el-form-item>
        <el-form-item label="备注"><el-input v-model="newMemory.notes" /></el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="memoryDialog = false">取消</el-button>
        <el-button type="primary" @click="createMemory">创建</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="benchmarkDialog" :title="`新增评测题 · ${activeDs?.name || ''}`" width="500px" append-to-body>
      <el-form :model="newBenchmark" label-position="top">
        <el-form-item label="测试问题" required><el-input v-model="newBenchmark.question" /></el-form-item>
        <el-form-item label="期望 SQL（参考口径）"><el-input v-model="newBenchmark.expected_sql" type="textarea" :rows="3" class="ng-mono" /></el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="benchmarkDialog = false">取消</el-button>
        <el-button type="primary" @click="createBenchmark">添加</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { useAppStore } from '../stores/app.js';
import { api } from '../api/client.js';

const store = useAppStore();
const canManage = computed(() => store.hasPermission('data_manage'));

const dbEngines = [
  { type: 'postgresql', short: 'PG', label: 'PostgreSQL', desc: '生产级关系库与数仓', defaultPort: 5432 },
  { type: 'mysql', short: 'MY', label: 'MySQL', desc: '常见业务库 / MariaDB', defaultPort: 3306 },
  { type: 'sqlite', short: 'SQ', label: 'SQLite', desc: '轻量本地嵌入式文件库', defaultPort: null },
  { type: 'duckdb', short: 'DK', label: 'DuckDB', desc: '高性能列式分析文件库', defaultPort: null },
];

const engineFilters = [
  { value: 'all', label: '全部' },
  { value: 'postgresql', label: 'PostgreSQL' },
  { value: 'mysql', label: 'MySQL' },
  { value: 'sqlite', label: 'SQLite' },
  { value: 'duckdb', label: 'DuckDB' },
];

function engineShort(type) {
  return dbEngines.find((e) => e.type === String(type || '').toLowerCase())?.short || 'DB';
}

function formatTime(ts) {
  if (!ts) return '未同步';
  return String(ts).replace('T', ' ').slice(0, 16);
}

// Level 1 state
const datasources = ref([]);
const dsSearch = ref('');
const dsEngineFilter = ref('all');
const activeDs = ref(null);
const syncingId = ref('');

const filteredDatasources = computed(() => {
  const q = dsSearch.value.trim().toLowerCase();
  return datasources.value.filter((d) => {
    if (dsEngineFilter.value !== 'all' && d.db_type !== dsEngineFilter.value) return false;
    if (!q) return true;
    return [d.name, d.database_name, d.description, d.host].some((v) => String(v || '').toLowerCase().includes(q));
  });
});

// Level 2 state
const rightTab = ref('tables');
const tables = ref([]);
const tableSearch = ref('');
const tableStateFilter = ref('all');
const relations = ref([]);
const metrics = ref([]);
const examples = ref([]);
const glossary = ref([]);
const memories = ref([]);
const benchmarks = ref([]);

const filteredTables = computed(() => {
  const q = tableSearch.value.trim().toLowerCase();
  return tables.value.filter((t) => {
    if (tableStateFilter.value === 'enabled' && t.is_enabled === false) return false;
    if (tableStateFilter.value === 'disabled' && t.is_enabled !== false) return false;
    if (!q) return true;
    return [t.table_name, t.schema_name, t.display_name, t.description].some((v) => String(v || '').toLowerCase().includes(q));
  });
});

const tableOptions = computed(() =>
  tables.value.map((t) => {
    const full = t.schema_name && t.schema_name !== 'main' ? `${t.schema_name}.${t.table_name}` : t.table_name;
    return { full, label: t.display_name ? `${full} · ${t.display_name}` : full, columns: t.columns_json || [] };
  }),
);

function columnsOfTable(fullName) {
  return tableOptions.value.find((t) => t.full === fullName)?.columns || [];
}

const consoleSql = ref('SELECT region AS "大区", COUNT(*) AS "订单数", SUM(revenue) AS "总营收"\nFROM demo_biz.sales_orders\nWHERE status = \'completed\'\nGROUP BY region\nORDER BY SUM(revenue) DESC;');
const runningSql = ref(false);
const consoleResult = ref(null);
const consoleError = ref('');

async function loadDatasources() {
  if (!store.activeProjectId) return;
  datasources.value = await api.get(`/api/projects/${store.activeProjectId}/datasources`);
  if (activeDs.value) {
    const refreshed = datasources.value.find((d) => d.id === activeDs.value.id);
    if (refreshed) {
      activeDs.value = refreshed;
      await loadDatasourceDetails(refreshed);
    } else {
      activeDs.value = null;
    }
  }
}

async function enterDatasource(ds) {
  const switched = ds.id !== activeDs.value?.id;
  activeDs.value = ds;
  if (switched) {
    rightTab.value = 'tables';
    consoleResult.value = null;
    consoleError.value = '';
    benchmarkSummary.value = null;
  }
  await loadDatasourceDetails(ds);
}

function exitDatasource() {
  activeDs.value = null;
  loadDatasources();
}

function switchActiveDsById(id) {
  const found = datasources.value.find((d) => d.id === id);
  if (found) enterDatasource(found);
}

async function loadDatasourceDetails(ds) {
  const pid = store.activeProjectId;
  const qs = `?datasource_id=${encodeURIComponent(ds.id)}`;
  const [tbls, rels, met, ex, gls, mem, bm] = await Promise.all([
    api.get(`/api/projects/${pid}/datasources/${ds.id}/tables`).catch(() => []),
    api.get(`/api/projects/${pid}/datasources/${ds.id}/relations`).catch(() => []),
    api.get(`/api/projects/${pid}/metrics${qs}`).catch(() => []),
    api.get(`/api/projects/${pid}/examples${qs}`).catch(() => []),
    api.get(`/api/projects/${pid}/glossary`).catch(() => []),
    api.get(`/api/projects/${pid}/memories`).catch(() => []),
    api.get(`/api/projects/${pid}/benchmarks${qs}`).catch(() => []),
  ]);
  tables.value = tbls || [];
  relations.value = rels || [];
  metrics.value = met || [];
  examples.value = ex || [];
  glossary.value = gls || [];
  memories.value = mem || [];
  benchmarks.value = bm || [];
}

async function syncMetadata(ds) {
  syncingId.value = ds.id;
  try {
    const res = await api.post(`/api/projects/${store.activeProjectId}/datasources/${ds.id}/sync`, {});
    ElMessage.success(`已同步 ${res.synced_tables} 张数据表`);
    await loadDatasources();
  } catch (err) {
    ElMessage.error(err.message);
  } finally {
    syncingId.value = '';
  }
}

async function deleteDs(ds) {
  try {
    await api.delete(`/api/projects/${store.activeProjectId}/datasources/${ds.id}`);
    ElMessage.success('数据源已删除');
    if (activeDs.value?.id === ds.id) activeDs.value = null;
    await loadDatasources();
  } catch (err) {
    ElMessage.error(err.message);
  }
}

// Create / Edit Datasource Slide-Over Sheet
const dsDrawer = reactive({ visible: false, editingId: '' });
const dsForm = reactive({
  name: '', db_type: 'postgresql', host: '127.0.0.1', port: 5432, database_name: '', username: '', password: '', file_path: '', description: '',
});
const connTestBanner = reactive({ ok: false, text: '' });
const testingConn = ref(false);
const savingDs = ref(false);

function pickEngine(eng) {
  dsForm.db_type = eng.type;
  if (eng.defaultPort) dsForm.port = eng.defaultPort;
  connTestBanner.text = '';
}

function openDsDrawer(existing) {
  connTestBanner.text = '';
  if (existing) {
    dsDrawer.editingId = existing.id;
    Object.assign(dsForm, {
      name: existing.name || '',
      db_type: existing.db_type || 'postgresql',
      host: existing.host || '127.0.0.1',
      port: existing.port || 5432,
      database_name: existing.database_name || '',
      username: existing.username || '',
      password: '',
      file_path: existing.file_path || '',
      description: existing.description || '',
    });
  } else {
    dsDrawer.editingId = '';
    Object.assign(dsForm, {
      name: '', db_type: 'postgresql', host: '127.0.0.1', port: 5432, database_name: '', username: '', password: '', file_path: '', description: '',
    });
  }
  dsDrawer.visible = true;
}

async function testDsConn() {
  testingConn.value = true;
  connTestBanner.text = '';
  try {
    const res = await api.post(`/api/projects/${store.activeProjectId}/datasources/test`, { ...dsForm });
    connTestBanner.ok = true;
    connTestBanner.text = `连接测试通过 · 延迟 ${res.latencyMs ?? res.latency_ms ?? 0} ms`;
  } catch (err) {
    connTestBanner.ok = false;
    connTestBanner.text = `连接失败：${err.message}`;
  } finally {
    testingConn.value = false;
  }
}

async function submitDs() {
  if (!dsForm.name.trim()) return ElMessage.warning('请填写数据源名称');
  savingDs.value = true;
  try {
    if (dsDrawer.editingId) {
      await api.put(`/api/projects/${store.activeProjectId}/datasources/${dsDrawer.editingId}`, { ...dsForm });
      ElMessage.success('连接配置已更新');
      dsDrawer.visible = false;
      await loadDatasources();
    } else {
      const created = await api.post(`/api/projects/${store.activeProjectId}/datasources`, { ...dsForm });
      ElMessage.success('数据源已创建并完成元数据同步');
      dsDrawer.visible = false;
      await loadDatasources();
      const found = datasources.value.find((d) => d.id === created.id);
      if (found) await enterDatasource(found);
    }
  } catch (err) {
    ElMessage.error(err.message);
  } finally {
    savingDs.value = false;
  }
}

// Drag-Drop CSV/Excel Import Sheet with Client-Side CSV Preview
const uploadDrawer = reactive({
  visible: false,
  name: '',
  file: null,
  dragover: false,
  uploading: false,
  previewCols: [],
  previewRows: [],
});

function openUploadDrawer() {
  Object.assign(uploadDrawer, { visible: true, name: '', file: null, dragover: false, uploading: false, previewCols: [], previewRows: [] });
}

function parseCsvPreview(file) {
  uploadDrawer.previewCols = [];
  uploadDrawer.previewRows = [];
  if (!file || !file.name.toLowerCase().endsWith('.csv')) return;
  const reader = new FileReader();
  reader.onload = () => {
    const lines = String(reader.result || '').split(/\r?\n/).filter((l) => l.trim()).slice(0, 6);
    if (lines.length < 2) return;
    const cols = lines[0].split(',').map((s) => s.replace(/^"|"$/g, '').trim());
    uploadDrawer.previewCols = cols;
    uploadDrawer.previewRows = lines.slice(1).map((line) => {
      const vals = line.split(',').map((s) => s.replace(/^"|"$/g, '').trim());
      const obj = {};
      cols.forEach((c, idx) => { obj[c] = vals[idx] ?? ''; });
      return obj;
    });
  };
  reader.readAsText(file.slice(0, 16384));
}

function onFileSelect(e) {
  const f = e.target.files?.[0] || null;
  uploadDrawer.file = f;
  if (f && !uploadDrawer.name) uploadDrawer.name = f.name.replace(/\.[^.]+$/, '');
  parseCsvPreview(f);
}

function handleFileDrop(e) {
  uploadDrawer.dragover = false;
  const f = e.dataTransfer?.files?.[0] || null;
  if (!f) return;
  uploadDrawer.file = f;
  if (!uploadDrawer.name) uploadDrawer.name = f.name.replace(/\.[^.]+$/, '');
  parseCsvPreview(f);
}

async function submitUpload() {
  if (!uploadDrawer.file) return;
  uploadDrawer.uploading = true;
  try {
    const fd = new FormData();
    fd.append('file', uploadDrawer.file);
    if (uploadDrawer.name.trim()) fd.append('name', uploadDrawer.name.trim());
    const created = await api.upload(`/api/projects/${store.activeProjectId}/datasources/upload`, fd);
    uploadDrawer.visible = false;
    ElMessage.success('表格已自动入库为 SQLite 数据源');
    await loadDatasources();
    const found = datasources.value.find((d) => d.id === created.id);
    if (found) await enterDatasource(found);
  } catch (err) {
    ElMessage.error(err.message);
  } finally {
    uploadDrawer.uploading = false;
  }
}

// Table Enable Toggle + Semantics + Live 10-Row Preview Sheet
async function toggleTableEnabled(row, val) {
  try {
    await api.put(`/api/projects/${store.activeProjectId}/tables/${row.id}`, { is_enabled: val });
    row.is_enabled = val;
    ElMessage.success(val ? `已启用 ${row.table_name} 参与 AI 问数` : `已隐藏 ${row.table_name}`);
  } catch (err) {
    ElMessage.error(err.message);
  }
}

const tableDrawer = reactive({
  visible: false,
  tab: 'schema',
  id: '',
  tableName: '',
  display_name: '',
  primary_time_column: '',
  description: '',
  rls_column: '',
  rls_claim: 'dept',
  rls_bypass_admin: true,
  columns: [],
  previewLoading: false,
  previewError: '',
  preview: null,
});
const savingTable = ref(false);

function openTableEditor(row, startTab = 'schema') {
  tableDrawer.id = row.id;
  tableDrawer.tab = startTab;
  tableDrawer.tableName = `${row.schema_name}.${row.table_name}`;
  tableDrawer.display_name = row.display_name || '';
  tableDrawer.primary_time_column = row.primary_time_column || '';
  tableDrawer.description = row.description || '';
  tableDrawer.rls_column = row.rls_column || '';
  tableDrawer.rls_claim = row.rls_claim || 'dept';
  tableDrawer.rls_bypass_admin = row.rls_bypass_admin !== false;
  tableDrawer.columns = JSON.parse(JSON.stringify(row.columns_json || []));
  tableDrawer.preview = null;
  tableDrawer.previewError = '';
  tableDrawer.visible = true;
}

async function loadTablePreview() {
  tableDrawer.tab = 'preview';
  if (tableDrawer.preview || tableDrawer.previewLoading) return;
  tableDrawer.previewLoading = true;
  tableDrawer.previewError = '';
  try {
    tableDrawer.preview = await api.get(`/api/projects/${store.activeProjectId}/tables/${tableDrawer.id}/preview`);
  } catch (err) {
    tableDrawer.previewError = err.message;
  } finally {
    tableDrawer.previewLoading = false;
  }
}

const COMMON_COL_ZH = {
  id: '主键编号', order_id: '订单编号', order_month: '订单月份', dept_code: '部门编码', dept_name: '部门名称',
  region: '所属大区', product_line: '产品线', customer_tier: '客户分层', revenue: '营收金额', cost: '成本金额',
  status: '业务状态', fiscal_year: '财年', annual_budget: '年度预算', headcount: '编制人数',
  created_at: '创建时间', updated_at: '更新时间', amount: '金额', total: '合计', name: '名称',
};

function autoFillChineseSemantics() {
  let filled = 0;
  for (const col of tableDrawer.columns) {
    if (!col.display_name && COMMON_COL_ZH[col.name?.toLowerCase()]) {
      col.display_name = COMMON_COL_ZH[col.name.toLowerCase()];
      filled++;
    }
  }
  ElMessage.success(filled > 0 ? `已智能补全 ${filled} 个字段的中文名称` : '所有常见字段已有中文标注');
}

async function saveTableSemantics() {
  savingTable.value = true;
  try {
    await api.put(`/api/projects/${store.activeProjectId}/tables/${tableDrawer.id}`, {
      display_name: tableDrawer.display_name,
      primary_time_column: tableDrawer.primary_time_column,
      description: tableDrawer.description,
      rls_column: tableDrawer.rls_column || '',
      rls_claim: tableDrawer.rls_claim || 'dept',
      rls_bypass_admin: Boolean(tableDrawer.rls_bypass_admin),
      columns_json: tableDrawer.columns,
    });
    tableDrawer.visible = false;
    ElMessage.success('表语义与行级安全策略已保存');
    await loadDatasourceDetails(activeDs.value);
  } catch (err) {
    ElMessage.error(err.message);
  } finally {
    savingTable.value = false;
  }
}

// MDL Cascading Relations
const relForm = reactive({ from_table: '', from_column: '', to_table: '', to_column: '', join_type: 'N:1', description: '' });
async function addRelation() {
  if (!relForm.from_table || !relForm.from_column || !relForm.to_table || !relForm.to_column) {
    return ElMessage.warning('请依次选择左表、左列、右表与右列');
  }
  try {
    await api.post(`/api/projects/${store.activeProjectId}/datasources/${activeDs.value.id}/relations`, { ...relForm });
    Object.assign(relForm, { from_table: '', from_column: '', to_table: '', to_column: '', description: '' });
    ElMessage.success('MDL 表关系已建立');
    await loadDatasourceDetails(activeDs.value);
  } catch (err) {
    ElMessage.error(err.message);
  }
}

async function deleteRelation(row) {
  await api.delete(`/api/projects/${store.activeProjectId}/relations/${row.id}`);
  ElMessage.success('关联已删除');
  await loadDatasourceDetails(activeDs.value);
}

// Semantic CRUD & Closed-Loop Console
async function deleteSemantic(resource, id) {
  await api.delete(`/api/projects/${store.activeProjectId}/${resource}/${id}`);
  ElMessage.success('已删除');
  if (activeDs.value) await loadDatasourceDetails(activeDs.value);
}

const verifyingId = ref('');
const verifyModal = reactive({ visible: false, name: '', result: null });
async function verifyMetric(row) {
  verifyingId.value = row.id;
  try {
    const res = await api.post(`/api/projects/${store.activeProjectId}/metrics/${row.id}/verify`, {});
    verifyModal.name = row.name;
    verifyModal.result = res;
    verifyModal.visible = true;
    await loadDatasourceDetails(activeDs.value);
  } catch (err) {
    ElMessage.error(err.message);
  } finally {
    verifyingId.value = '';
  }
}

const metricDialog = ref(false);
const newMetric = reactive({ name: '', category: '通用指标', sql_formula: '', description: '' });
function openNewMetric(prefillSql = '') {
  Object.assign(newMetric, { name: '', category: '通用指标', sql_formula: prefillSql || '', description: '' });
  metricDialog.value = true;
}
async function createMetric() {
  try {
    await api.post(`/api/projects/${store.activeProjectId}/metrics`, { ...newMetric, datasource_id: activeDs.value?.id || null });
    metricDialog.value = false;
    ElMessage.success('业务指标已创建');
    await loadDatasourceDetails(activeDs.value);
  } catch (err) { ElMessage.error(err.message); }
}

const exampleDialog = ref(false);
const newExample = reactive({ question: '', sql_query: '', explanation: '' });
function openNewExample(prefillSql = '') {
  Object.assign(newExample, { question: '', sql_query: prefillSql || '', explanation: '' });
  exampleDialog.value = true;
}
async function createExample() {
  try {
    await api.post(`/api/projects/${store.activeProjectId}/examples`, { ...newExample, datasource_id: activeDs.value?.id || null });
    exampleDialog.value = false;
    ElMessage.success('SQL 样例已保存');
    await loadDatasourceDetails(activeDs.value);
  } catch (err) { ElMessage.error(err.message); }
}

const glossaryDialog = ref(false);
const newGlossary = reactive({ term: '', synonymsText: '', definition: '', filter_sql: '' });
async function createGlossary() {
  try {
    const synonyms = newGlossary.synonymsText.split(/[,，]/).map((s) => s.trim()).filter(Boolean);
    await api.post(`/api/projects/${store.activeProjectId}/glossary`, { term: newGlossary.term, synonyms, definition: newGlossary.definition, filter_sql: newGlossary.filter_sql });
    glossaryDialog.value = false;
    Object.assign(newGlossary, { term: '', synonymsText: '', definition: '', filter_sql: '' });
    ElMessage.success('词条已添加');
    await loadDatasourceDetails(activeDs.value);
  } catch (err) { ElMessage.error(err.message); }
}

const memoryDialog = ref(false);
const newMemory = reactive({ phrase: '', canonical_value: '', target_table: '', target_column: '', notes: '' });
async function createMemory() {
  try {
    await api.post(`/api/projects/${store.activeProjectId}/memories`, { ...newMemory });
    memoryDialog.value = false;
    Object.assign(newMemory, { phrase: '', canonical_value: '', target_table: '', target_column: '', notes: '' });
    ElMessage.success('消歧记忆已添加');
    await loadDatasourceDetails(activeDs.value);
  } catch (err) { ElMessage.error(err.message); }
}

const benchmarkDialog = ref(false);
const newBenchmark = reactive({ question: '', expected_sql: '' });
const runningBenchmarks = ref(false);
const benchmarkSummary = ref(null);

async function createBenchmark() {
  try {
    await api.post(`/api/projects/${store.activeProjectId}/benchmarks`, { ...newBenchmark, datasource_id: activeDs.value?.id || null });
    benchmarkDialog.value = false;
    Object.assign(newBenchmark, { question: '', expected_sql: '' });
    ElMessage.success('评测题已添加');
    await loadDatasourceDetails(activeDs.value);
  } catch (err) { ElMessage.error(err.message); }
}

async function runBenchmarks() {
  runningBenchmarks.value = true;
  try {
    benchmarkSummary.value = await api.post(`/api/projects/${store.activeProjectId}/benchmarks/run`, {
      datasource_id: activeDs.value?.id || null,
    });
    ElMessage.success(`批量评测完成：通过 ${benchmarkSummary.value.passed}/${benchmarkSummary.value.total}`);
    await loadDatasourceDetails(activeDs.value);
  } catch (err) {
    ElMessage.error(err.message);
  } finally {
    runningBenchmarks.value = false;
  }
}

function insertTableSelect(t) {
  const refName = t.schema_name && t.schema_name !== 'main' ? `${t.schema_name}.${t.table_name}` : t.table_name;
  consoleSql.value = `SELECT *\nFROM ${refName}\nLIMIT 20;`;
}

function openSqlInConsole(sql) {
  consoleSql.value = sql || '';
  rightTab.value = 'console';
}

async function runConsoleSql() {
  if (!activeDs.value || !consoleSql.value.trim()) return;
  runningSql.value = true;
  consoleError.value = '';
  try {
    consoleResult.value = await api.post(`/api/projects/${store.activeProjectId}/datasources/${activeDs.value.id}/query`, {
      sql: consoleSql.value,
    });
  } catch (err) {
    consoleError.value = err.message;
    consoleResult.value = null;
  } finally {
    runningSql.value = false;
  }
}

function exportConsoleCsv() {
  if (!consoleResult.value?.rows?.length) return;
  const cols = consoleResult.value.columns || [];
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [cols.map(esc).join(','), ...consoleResult.value.rows.map((r) => cols.map((c) => esc(r[c])).join(','))];
  const blob = new Blob([`\uFEFF${lines.join('\n')}`], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${activeDs.value?.name || 'query'}-${Date.now()}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}

onMounted(loadDatasources);
</script>

<style scoped>
.ng-filter-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 18px;
}

.ng-ds-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(360px, 1fr));
  gap: 16px;
}

.ng-ds-card {
  background: #ffffff;
  border: 1px solid var(--ng-border);
  border-radius: 14px;
  padding: 20px 22px 16px;
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 14px;
  transition: border-color 0.15s, box-shadow 0.15s, transform 0.15s;
}

.ng-ds-card:hover {
  border-color: var(--ng-ink);
  box-shadow: 0 10px 30px -12px rgba(9, 9, 11, 0.1);
  transform: translateY(-1px);
}

.ng-ds-card-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.ng-ds-card-brand {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}

.ng-engine-badge {
  width: 38px;
  height: 38px;
  border-radius: 9px;
  background: #09090b;
  color: #ffffff;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12.5px;
  font-weight: 700;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.ng-engine-badge.sm {
  width: 28px;
  height: 28px;
  border-radius: 7px;
  font-size: 11px;
}

.ng-ds-card-titles {
  min-width: 0;
}

.ng-ds-card-name {
  font-size: 15px;
  font-weight: 650;
  color: var(--ng-ink);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ng-ds-card-conn {
  font-size: 11.5px;
  color: var(--ng-ink-muted);
  margin-top: 2px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ng-ds-card-desc {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.55;
  color: var(--ng-ink-secondary);
  min-height: 38px;
}

.ng-ds-stats {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 8px;
  padding: 12px 0;
  border-top: 1px solid var(--ng-border-subtle);
  border-bottom: 1px solid var(--ng-border-subtle);
}

.ng-ds-stat {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.ng-ds-stat-val {
  font-size: 15px;
  font-weight: 650;
  color: var(--ng-ink);
  font-variant-numeric: tabular-nums;
}

.ng-ds-stat-lbl {
  font-size: 11px;
  color: var(--ng-ink-muted);
}

.ng-ds-card-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.ng-ds-sync-time {
  font-size: 11.5px;
  color: var(--ng-ink-faint);
}

.ng-ds-card-ops {
  display: flex;
  align-items: center;
  gap: 6px;
}

/* Level 2 Drill-Down Header */
.ng-drill-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  flex-wrap: wrap;
  margin-bottom: 18px;
}

.ng-drill-left {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.ng-back-btn {
  border: 1px solid var(--ng-border);
  background: #ffffff;
  color: var(--ng-ink-secondary);
  font-size: 12.5px;
  font-weight: 500;
  padding: 5px 11px;
  border-radius: 7px;
  cursor: pointer;
  transition: all 0.14s;
}

.ng-back-btn:hover {
  border-color: var(--ng-ink);
  color: var(--ng-ink);
}

.ng-drill-sep {
  color: var(--ng-border-strong);
}

.ng-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 14px;
}

.ng-toolbar-left {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  font-size: 13.5px;
}

.ng-toolbar-desc {
  font-size: 12.5px;
  color: var(--ng-ink-muted);
}

.ng-sub-label {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--ng-ink);
  margin-bottom: 10px;
}

.ng-rel-builder {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
}

.ng-inline-code {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12px;
  background: var(--ng-subtle);
  padding: 2px 6px;
  border-radius: 5px;
  color: var(--ng-ink);
}

.ng-join-pill {
  margin: 0 8px;
  font-size: 11px;
  font-weight: 600;
  color: var(--ng-ink);
  background: #e4e4e7;
  padding: 2px 7px;
  border-radius: 999px;
}

.ng-status-inline {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12.5px;
  color: var(--ng-ink-secondary);
}

.ng-card-stack {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.ng-stack-lg {
  display: flex;
  flex-direction: column;
  gap: 28px;
}

.ng-example-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.ng-example-title-row {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 14px;
}

.ng-example-desc {
  margin-top: 4px;
  font-size: 12.5px;
  color: var(--ng-ink-muted);
}

.ng-chip {
  display: inline-block;
  font-size: 11.5px;
  color: var(--ng-ink-secondary);
  background: var(--ng-subtle);
  border: 1px solid var(--ng-border);
  padding: 1px 8px;
  border-radius: 999px;
  margin: 2px 4px 2px 0;
}

.ng-cheatsheet {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 10px;
}

.ng-cheatsheet-lbl {
  font-size: 12px;
  color: var(--ng-ink-muted);
}

.ng-table-chip {
  border: 1px solid var(--ng-border);
  background: var(--ng-subtle);
  color: var(--ng-ink);
  font-size: 11.5px;
  padding: 2px 8px;
  border-radius: 6px;
  cursor: pointer;
}

.ng-table-chip:hover {
  border-color: var(--ng-ink);
  background: #ffffff;
}

/* Engine Selector Grid inside Drawer */
.ng-engine-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 10px;
  width: 100%;
}

.ng-engine-card {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 11px 12px;
  border-radius: 10px;
  border: 1px solid var(--ng-border);
  background: #ffffff;
  text-align: left;
  cursor: pointer;
  transition: all 0.14s;
}

.ng-engine-card:hover:not(:disabled) {
  border-color: var(--ng-border-strong);
}

.ng-engine-card.active {
  border-color: var(--ng-ink);
  box-shadow: 0 0 0 1px var(--ng-ink);
  background: #fafafa;
}

.ng-engine-card:disabled {
  opacity: 0.65;
  cursor: not-allowed;
}

.ng-engine-card-name {
  font-size: 13px;
  font-weight: 600;
  color: var(--ng-ink);
}

.ng-engine-card-sub {
  font-size: 11px;
  color: var(--ng-ink-muted);
}

.ng-conn-banner {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 13px;
  border-radius: 9px;
  font-size: 12.5px;
  margin-bottom: 14px;
}

.ng-conn-banner.ok {
  background: #f0fdf4;
  border: 1px solid #bbf7d0;
  color: #166534;
}

.ng-conn-banner.err {
  background: #fff1f2;
  border: 1px solid #fecdd3;
  color: #be123c;
}

.ng-sheet-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-top: 16px;
  margin-top: 10px;
  border-top: 1px solid var(--ng-border-subtle);
}

.ng-dropzone {
  border: 1.5px dashed var(--ng-border-strong);
  border-radius: 12px;
  padding: 34px 20px;
  text-align: center;
  background: #fafafa;
  cursor: pointer;
  transition: all 0.14s;
}

.ng-dropzone:hover,
.ng-dropzone.dragover {
  border-color: var(--ng-ink);
  background: #f4f4f5;
}

.ng-dropzone-title {
  font-size: 13.5px;
  font-weight: 600;
  color: var(--ng-ink);
}

.ng-dropzone-sub {
  margin-top: 6px;
  font-size: 12px;
  color: var(--ng-ink-muted);
}

.ng-error-box {
  margin-top: 12px;
  padding: 11px 14px;
  border-radius: 9px;
  background: #fff1f2;
  border: 1px solid #fecdd3;
  color: #be123c;
  font-size: 12.5px;
}

.ng-rls-box {
  margin: 4px 0 14px;
  padding: 13px 15px;
  border-radius: 10px;
  border: 1px solid var(--ng-border);
  background: #fafafa;
}

.ng-rls-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
}

.ng-rls-title {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--ng-ink);
}

.ng-rls-desc {
  margin-top: 2px;
  font-size: 11.5px;
  color: var(--ng-ink-muted);
  line-height: 1.5;
}

.ng-rls-grid {
  display: grid;
  grid-template-columns: 1fr 1fr 1fr;
  gap: 12px;
}
</style>
