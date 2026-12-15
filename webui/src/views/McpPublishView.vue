<template>
  <div class="ng-page">
    <!-- ==================== LEVEL 1: MCP SERVERS OVERVIEW ==================== -->
    <template v-if="!activeGroup">
      <div class="ng-page-header">
        <div>
          <h1 class="ng-page-title">MCP 服务发布</h1>
          <p class="ng-page-subtitle">为内功台、Octop、Cursor 与外部 Agent 签发隔离授权的 Streamable HTTP MCP 服务，统一管控数据边界、脱敏与审计。</p>
        </div>
        <div class="ng-actions" v-if="canManage">
          <el-button type="primary" @click="openGroupSheet(null)">+ 新建 MCP 服务</el-button>
        </div>
      </div>

      <!-- KPI Strip -->
      <div class="ng-kpi-grid">
        <div class="ng-kpi-card">
          <div class="ng-kpi-label">MCP 服务实例</div>
          <div class="ng-kpi-value">{{ groups.length }}</div>
          <div class="ng-kpi-hint">运行中 {{ groups.filter(g => g.is_enabled).length }} 个</div>
        </div>
        <div class="ng-kpi-card">
          <div class="ng-kpi-label">累计工具调用</div>
          <div class="ng-kpi-value">{{ totalCalls.toLocaleString() }}</div>
          <div class="ng-kpi-hint">Streamable HTTP · JSON-RPC 2.0</div>
        </div>
        <div class="ng-kpi-card">
          <div class="ng-kpi-label">可授权资产池</div>
          <div class="ng-kpi-value">{{ datasources.length }} 库 · {{ kbs.length }} 知识库</div>
          <div class="ng-kpi-hint">按服务实例细粒度隔离授权</div>
        </div>
      </div>

      <!-- MCP Service Cards -->
      <div v-if="groups.length" class="ng-pub-list">
        <div v-for="g in groups" :key="g.id" class="ng-card ng-pub-card" @click="enterGroup(g)">
          <div class="ng-pub-head">
            <div class="ng-row-id">
              <span class="ng-row-icon ng-row-icon--dark">MCP</span>
              <div class="ng-row-text">
                <div class="ng-row-title">
                  <span>{{ g.name }}</span>
                  <span class="ng-chip" :class="g.is_enabled ? 'ng-chip--green' : 'ng-chip--amber'">
                    <span class="ng-dot" :class="g.is_enabled ? 'green' : 'amber'"></span>
                    {{ g.is_enabled ? '运行中' : '已熔断停用' }}
                  </span>
                </div>
                <div class="ng-row-sub">
                  <span>{{ g.description || '对外提供只读问数、表结构探索与知识库检索 MCP 工具' }}</span>
                </div>
              </div>
            </div>
            <div @click.stop>
              <el-switch
                v-if="canManage"
                :model-value="g.is_enabled"
                size="small"
                @change="(val) => toggleGroupEnabled(g, val)"
              />
            </div>
          </div>

          <!-- Bound Scope Strip -->
          <div class="ng-scope-row">
            <span class="ng-scope-lbl">开放工具</span>
            <span v-for="t in resolveToolNames(g)" :key="t" class="ng-chip ng-mono">{{ t }}</span>

            <span class="ng-scope-sep">|</span>
            <span class="ng-scope-lbl">授权数据源</span>
            <span v-for="label in resolveDsNames(g)" :key="label" class="ng-chip">{{ label }}</span>

            <span class="ng-scope-sep">|</span>
            <span class="ng-scope-lbl">授权知识库</span>
            <span v-for="label in resolveKbNames(g)" :key="label" class="ng-chip">{{ label }}</span>
          </div>

          <!-- Token & Actions Footer -->
          <div class="ng-card-foot" @click.stop>
            <div class="ng-pub-key-area">
              <code class="ng-key-code">{{ revealedKeys[g.id] ? g.api_key : maskApiKey(g.api_key) }}</code>
              <button class="ng-ghost-btn" @click="revealedKeys[g.id] = !revealedKeys[g.id]">
                {{ revealedKeys[g.id] ? '隐藏' : '显示' }}
              </button>
              <button class="ng-ghost-btn" @click="copy(g.api_key)">复制 Token</button>
              <span class="ng-pub-meta">累计 {{ g.call_count || 0 }} 次调用 · {{ g.last_called_at ? `最近 ${formatTime(g.last_called_at)}` : '尚未调用' }}</span>
            </div>

            <div class="ng-row-actions">
              <button v-if="canManage" class="ng-ghost-btn" @click="openGroupSheet(g)">编辑范围</button>
              <button v-if="canManage" class="ng-ghost-btn" @click="rotateKey(g)">轮换 Token</button>
              <button v-if="canManage" class="ng-ghost-btn ng-ghost-btn--danger" @click="deleteGroup(g)">删除</button>
              <button class="ng-ghost-btn ng-ghost-btn--bordered" @click="enterGroup(g)">调试与接入 →</button>
            </div>
          </div>
        </div>
      </div>

      <div v-else class="ng-card ng-empty">
        <div style="font-weight: 600; color: var(--ng-ink); margin-bottom: 6px">暂无 MCP 服务实例</div>
        <div>创建一个 MCP 服务，为内功台、Octop 或 Cursor 分配受控的只读工具集与认证令牌。</div>
      </div>
    </template>

    <!-- ==================== LEVEL 2: MCP SERVER STUDIO ==================== -->
    <template v-else>
      <div class="ng-drill-shell">
        <div class="ng-drill-crumb">
          <button class="ng-back-link" @click="exitGroup">← MCP 服务列表</button>
          <span class="ng-drill-sep">/</span>
          <span class="ng-row-icon ng-row-icon--dark" style="width: 28px; height: 28px; font-size: 10px">MCP</span>
          <strong style="font-size: 15.5px">{{ activeGroup.name }}</strong>
          <span class="ng-chip" :class="activeGroup.is_enabled ? 'ng-chip--green' : 'ng-chip--amber'">
            <span class="ng-dot" :class="activeGroup.is_enabled ? 'green' : 'amber'"></span>
            {{ activeGroup.is_enabled ? '运行中' : '已停用' }}
          </span>
        </div>
        <div class="ng-actions" v-if="canManage">
          <el-button size="small" @click="openGroupSheet(activeGroup)">编辑授权范围</el-button>
          <el-button size="small" @click="rotateKey(activeGroup)">轮换 Token</el-button>
        </div>
      </div>

      <!-- Endpoint & Auth Banner -->
      <div class="ng-card ng-endpoint-banner">
        <div class="ng-endpoint-grid">
          <div class="ng-endpoint-row">
            <span class="ng-scope-lbl">MCP 端点</span>
            <code class="ng-key-code">{{ mcpEndpointUrl }}</code>
            <button class="ng-ghost-btn ng-ghost-btn--bordered" @click="copy(mcpEndpointUrl)">复制地址</button>
          </div>
          <div class="ng-endpoint-row">
            <span class="ng-scope-lbl">Bearer Token</span>
            <code class="ng-key-code">{{ revealedKeys[activeGroup.id] ? activeGroup.api_key : maskApiKey(activeGroup.api_key) }}</code>
            <button class="ng-ghost-btn" @click="revealedKeys[activeGroup.id] = !revealedKeys[activeGroup.id]">
              {{ revealedKeys[activeGroup.id] ? '隐藏' : '显示' }}
            </button>
            <button class="ng-ghost-btn ng-ghost-btn--bordered" @click="copy(activeGroup.api_key)">复制 Token</button>
          </div>
        </div>
      </div>

      <!-- Tabs -->
      <div class="ng-tabs">
        <button class="ng-tab" :class="{ active: detailTab === 'tools' }" @click="detailTab = 'tools'">
          工具在线调试 <span class="ng-tab-count">{{ discoveredTools.length }}</span>
        </button>
        <button class="ng-tab" :class="{ active: detailTab === 'connect' }" @click="detailTab = 'connect'">
          客户端接入配置
        </button>
        <button class="ng-tab" :class="{ active: detailTab === 'logs' }" @click="openLogsTab">
          调用审计日志 <span class="ng-tab-count">{{ groupLogs.length }}</span>
        </button>
      </div>

      <!-- Tab 1: Live MCP Tools Discovery & Invocation -->
      <div v-if="detailTab === 'tools'" class="ng-mcp-split">
        <!-- Left: Discovered Tools List + Dynamic Input Form -->
        <div class="ng-card">
          <div class="ng-card-head">
            <span class="ng-card-head-title">已发现 MCP 工具（tools/list）</span>
            <button class="ng-ghost-btn" :disabled="loadingTools" @click="discoverTools">
              {{ loadingTools ? '刷新中...' : '重新探测' }}
            </button>
          </div>
          <div class="ng-card-body">
            <div class="ng-tool-pills">
              <button
                v-for="t in discoveredTools"
                :key="t.name"
                type="button"
                class="ng-tool-pill"
                :class="{ active: selectedToolName === t.name }"
                @click="selectMcpTool(t)"
              >
                <span class="ng-mono" style="font-weight: 600">{{ t.name }}</span>
              </button>
            </div>

            <div v-if="selectedTool" class="ng-tool-form-wrap">
              <div class="ng-tool-desc">{{ selectedTool.description }}</div>
              <el-form label-position="top" size="small">
                <el-form-item
                  v-for="(schema, key) in (selectedTool.inputSchema?.properties || {})"
                  :key="key"
                  :label="`${key}${isRequiredParam(key) ? ' *' : ''} — ${schema.description || ''}`"
                >
                  <el-input
                    v-if="key === 'sql' || key === 'question'"
                    v-model="toolArgs[key]"
                    type="textarea"
                    :rows="key === 'sql' ? 4 : 3"
                    :class="key === 'sql' ? 'ng-mono' : ''"
                  />
                  <el-input v-else v-model="toolArgs[key]" :placeholder="schema.type === 'integer' ? '例如 5' : '可选参数'" />
                </el-form-item>
                <el-button type="primary" style="width: 100%" :loading="callingTool" @click="callSelectedTool">
                  发送真实 MCP tools/call 请求
                </el-button>
              </el-form>
            </div>
            <div v-else class="ng-empty" style="padding: 24px 0">正在通过 JSON-RPC 2.0 探测工具列表...</div>
          </div>
        </div>

        <!-- Right: Live JSON-RPC Result Viewer -->
        <div class="ng-card">
          <div class="ng-card-head">
            <div class="ng-card-head-title">
              <span>调用响应</span>
              <span v-if="rpcLatency > 0" class="ng-chip" :class="rpcError ? 'ng-chip--red' : 'ng-chip--green'">
                <span class="ng-dot" :class="rpcError ? 'red' : 'green'"></span>
                {{ rpcError ? 'ERROR' : 'OK' }} · {{ rpcLatency }} ms
              </span>
            </div>
            <div class="ng-segmented">
              <button class="ng-segmented-btn" :class="{ active: rpcView === 'visual' }" @click="rpcView = 'visual'">可读视图</button>
              <button class="ng-segmented-btn" :class="{ active: rpcView === 'json' }" @click="rpcView = 'json'">JSON-RPC 原文</button>
            </div>
          </div>

          <div class="ng-card-body">
            <div v-if="!rpcResponse" class="ng-empty">选择左侧任意 MCP 工具并发送请求，即可在线验证权限隔离、字段脱敏与真实响应。</div>
            <template v-else-if="rpcView === 'visual'">
              <div v-if="rpcResponse.error" class="ng-error-box">
                JSON-RPC Error ({{ rpcResponse.error.code }})：{{ rpcResponse.error.message }}
              </div>
              <div v-else class="ng-rpc-visual">
                <div class="ng-markdown" v-html="renderRpcMarkdown(rpcResponse.result?.content?.[0]?.text)"></div>
                <pre v-if="rpcResponse.result?.structuredContent?.sql_query || rpcResponse.result?.structuredContent?.sql" class="ng-code-block">{{ rpcResponse.result.structuredContent.sql_query || rpcResponse.result.structuredContent.sql }}</pre>
                <div v-if="rpcResultRows.length" style="overflow-x: auto">
                  <el-table :data="rpcResultRows.slice(0, 20)" size="small" max-height="240">
                    <el-table-column v-for="c in rpcResultCols" :key="c" :prop="c" :label="c" min-width="100" show-overflow-tooltip />
                  </el-table>
                </div>
                <div v-if="rpcResponse.result?.structuredContent?.citations?.length" class="ng-pg-cites">
                  <span v-for="c in rpcResponse.result.structuredContent.citations" :key="c.index" class="ng-chip ng-chip--blue">
                    [{{ c.index }}] {{ c.filename }} · 第 {{ c.page_no }} 页
                  </span>
                </div>
              </div>
            </template>
            <pre v-else class="ng-code-block" style="max-height: 460px">{{ JSON.stringify(rpcResponse, null, 2) }}</pre>
          </div>
        </div>
      </div>

      <!-- Tab 2: Client Integration Configs -->
      <div v-else-if="detailTab === 'connect'" class="ng-card">
        <div class="ng-card-head">
          <div class="ng-segmented">
            <button v-for="s in clientTabs" :key="s.key" class="ng-segmented-btn" :class="{ active: clientLang === s.key }" @click="clientLang = s.key">
              {{ s.label }}
            </button>
          </div>
          <el-button size="small" type="primary" @click="copy(activeSnippet)">一键复制配置</el-button>
        </div>
        <div class="ng-card-body">
          <pre class="ng-code-block" style="min-height: 260px">{{ activeSnippet }}</pre>
        </div>
      </div>

      <!-- Tab 3: Audit Logs -->
      <div v-else class="ng-card">
        <div class="ng-card-head">
          <span class="ng-card-head-title">
            <span>最近 MCP 工具调用审计</span>
            <span class="ng-chip">{{ groupLogs.length }} 条</span>
          </span>
          <button class="ng-ghost-btn ng-ghost-btn--bordered" @click="loadGroupLogs">刷新日志</button>
        </div>
        <div v-if="!groupLogs.length" class="ng-empty">当前 MCP 服务暂无调用记录</div>
        <div v-else class="ng-list">
          <div v-for="(row, idx) in groupLogs" :key="idx" class="ng-list-row">
            <div class="ng-row-id">
              <span class="ng-row-icon" style="width: 30px; height: 30px; font-size: 10px">RPC</span>
              <div class="ng-row-text">
                <div class="ng-row-title">
                  <code class="ng-mono">{{ extractToolFromOp(row.operation) }}</code>
                  <span class="ng-chip ng-chip--green"><span class="ng-dot green"></span>200 OK</span>
                </div>
                <div class="ng-row-sub ng-mono">
                  <span>{{ formatTime(row.created_at) }}</span>
                  <span>·</span>
                  <span>{{ row.model_name }}</span>
                </div>
              </div>
            </div>
            <div class="ng-row-meta ng-mono" style="font-size: 12px">
              <span style="color: var(--ng-ink-muted)">{{ row.total_tokens || 0 }} tok</span>
              <span class="ng-chip">{{ row.latency_ms }} ms</span>
            </div>
          </div>
        </div>
      </div>
    </template>

    <!-- Create / Edit MCP Service Drawer -->
    <el-drawer
      v-model="groupSheet.visible"
      :title="groupSheet.editingId ? '编辑 MCP 服务授权范围' : '新建 MCP 服务实例'"
      size="520px"
      append-to-body
    >
      <el-form :model="groupForm" label-position="top">
        <el-form-item label="MCP 服务名称" required>
          <el-input v-model="groupForm.name" placeholder="例如：内功台经营分析 MCP 服务" />
        </el-form-item>
        <el-form-item label="用途与边界说明">
          <el-input v-model="groupForm.description" type="textarea" :rows="2" placeholder="注明挂载方（内功台/Octop/Cursor）与权限范围" />
        </el-form-item>

        <el-form-item label="开放 MCP 工具组" required>
          <el-checkbox-group v-model="groupForm.allowed_modes">
            <el-checkbox label="ask_data">数据查询工具（ask_data / list_tables / run_readonly_sql）</el-checkbox>
            <el-checkbox label="ask_doc">文档检索工具（ask_doc / search_documents）</el-checkbox>
          </el-checkbox-group>
        </el-form-item>

        <el-form-item v-if="groupForm.allowed_modes.includes('ask_data')" label="授权数据源白名单（留空表示允许当前项目全部数据源）">
          <el-select v-model="groupForm.bound_datasource_ids" multiple clearable style="width: 100%" placeholder="选择限定开放的数据源">
            <el-option v-for="d in datasources" :key="d.id" :label="`${d.name} (${d.db_type})`" :value="d.id" />
          </el-select>
        </el-form-item>

        <el-form-item v-if="groupForm.allowed_modes.includes('ask_doc')" label="授权知识库白名单（留空表示允许当前项目全部知识库）">
          <el-select v-model="groupForm.bound_kb_ids" multiple clearable style="width: 100%" placeholder="选择限定开放的知识库">
            <el-option v-for="k in kbs" :key="k.id" :label="k.name" :value="k.id" />
          </el-select>
        </el-form-item>

        <el-form-item label="服务状态">
          <el-switch v-model="groupForm.is_enabled" active-text="立即启用对外挂载" inactive-text="暂不启用" />
        </el-form-item>

        <div class="ng-sheet-footer">
          <span></span>
          <div class="ng-actions">
            <el-button @click="groupSheet.visible = false">取消</el-button>
            <el-button type="primary" :loading="savingGroup" @click="submitGroup">
              {{ groupSheet.editingId ? '保存授权配置' : '创建并签发 Token' }}
            </el-button>
          </div>
        </div>
      </el-form>
    </el-drawer>

    <!-- One-Time Token Issued Dialog -->
    <el-dialog v-model="issuedKeyModal.visible" title="MCP 认证令牌已签发（请妥善保存）" width="500px" append-to-body>
      <p style="margin: 0 0 12px; font-size: 13px; color: var(--ng-ink-secondary)">
        MCP 服务 <strong>{{ issuedKeyModal.name }}</strong> 的新认证令牌如下：
      </p>
      <div class="ng-issued-key-box">
        <code class="ng-mono" style="font-size: 12.5px; word-break: break-all">{{ issuedKeyModal.apiKey }}</code>
        <el-button type="primary" size="small" @click="copy(issuedKeyModal.apiKey)">复制 Token</el-button>
      </div>
      <template #footer>
        <el-button @click="issuedKeyModal.visible = false">关闭</el-button>
        <el-button type="primary" @click="openIssuedGroup">立即进入调试与接入 →</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { marked } from 'marked';
import { useAppStore } from '../stores/app.js';
import { api } from '../api/client.js';

const store = useAppStore();
const canManage = computed(() => store.hasPermission('approve_config') || store.hasPermission('data_manage'));

const groups = ref([]);
const datasources = ref([]);
const kbs = ref([]);
const activeGroup = ref(null);
const detailTab = ref('tools');
const revealedKeys = reactive({});
const groupLogs = ref([]);

const totalCalls = computed(() => groups.value.reduce((acc, g) => acc + Number(g.call_count || 0), 0));
const mcpEndpointUrl = computed(() => `${window.location.origin}/api/mcp/v1/projects/${store.activeProjectId}`);

function renderRpcMarkdown(text) {
  return marked.parse(String(text || ''), { breaks: true });
}

function maskApiKey(key) {
  const s = String(key || '');
  if (s.length <= 12) return 'ngk_••••';
  return `${s.slice(0, 8)}••••${s.slice(-4)}`;
}

function formatTime(ts) {
  if (!ts) return '—';
  return String(ts).replace('T', ' ').slice(0, 16);
}

function extractToolFromOp(op) {
  const parts = String(op || '').split(':');
  return parts[parts.length - 1] || op;
}

function resolveToolNames(g) {
  const modes = g.allowed_modes_json || ['ask_data', 'ask_doc'];
  const list = [];
  if (modes.includes('ask_data') && modes.includes('ask_doc')) list.push('ask_hybrid');
  if (modes.includes('ask_data')) list.push('ask_data', 'list_tables', 'run_readonly_sql');
  if (modes.includes('ask_doc')) list.push('ask_doc', 'search_documents');
  return list;
}

function resolveDsNames(g) {
  const modes = g.allowed_modes_json || ['ask_data', 'ask_doc'];
  if (!modes.includes('ask_data')) return ['未开放'];
  const ids = g.bound_datasource_ids_json || [];
  if (!ids.length) return ['全部数据源'];
  return ids.map((id) => datasources.value.find((d) => d.id === id)?.name || id);
}

function resolveKbNames(g) {
  const modes = g.allowed_modes_json || ['ask_data', 'ask_doc'];
  if (!modes.includes('ask_doc')) return ['未开放'];
  const ids = g.bound_kb_ids_json || [];
  if (!ids.length) return ['全部知识库'];
  return ids.map((id) => kbs.value.find((k) => k.id === id)?.name || id);
}

async function copy(text) {
  try {
    await navigator.clipboard.writeText(String(text || ''));
    ElMessage.success('已复制到剪贴板');
  } catch {
    ElMessage.info('请手动复制');
  }
}

async function loadAll() {
  const pid = store.activeProjectId;
  if (!pid) return;
  const [gs, ds, kbList] = await Promise.all([
    api.get(`/api/projects/${pid}/publish-groups`).catch(() => []),
    api.get(`/api/projects/${pid}/datasources`).catch(() => []),
    api.get(`/api/projects/${pid}/knowledge-bases`).catch(() => []),
  ]);
  groups.value = gs || [];
  datasources.value = ds || [];
  kbs.value = kbList || [];
  if (activeGroup.value) {
    activeGroup.value = groups.value.find((x) => x.id === activeGroup.value.id) || null;
  }
}

async function toggleGroupEnabled(g, val) {
  try {
    await api.put(`/api/projects/${store.activeProjectId}/publish-groups/${g.id}`, { is_enabled: val });
    g.is_enabled = val;
    ElMessage.success(val ? 'MCP 服务已启用' : 'MCP 服务已熔断停用');
  } catch (err) { ElMessage.error(err.message); }
}

// Level 2: Live MCP Inspector
const loadingTools = ref(false);
const discoveredTools = ref([]);
const selectedToolName = ref('');
const toolArgs = reactive({});
const callingTool = ref(false);
const rpcResponse = ref(null);
const rpcLatency = ref(0);
const rpcError = ref(false);
const rpcView = ref('visual');

const selectedTool = computed(() => discoveredTools.value.find((t) => t.name === selectedToolName.value) || null);
const rpcResultRows = computed(() => {
  const sc = rpcResponse.value?.result?.structuredContent;
  return sc?.result?.rows || sc?.rows || [];
});
const rpcResultCols = computed(() => {
  const sc = rpcResponse.value?.result?.structuredContent;
  return sc?.result?.columns || sc?.columns || Object.keys(rpcResultRows.value[0] || {});
});

function isRequiredParam(key) {
  return (selectedTool.value?.inputSchema?.required || []).includes(key);
}

function selectMcpTool(t) {
  selectedToolName.value = t.name;
  for (const k of Object.keys(toolArgs)) delete toolArgs[k];
  const defaults = {
    ask_hybrid: { question: '华东大区已确认营收排名如何？公司规定的预算预警红线是多少？' },
    ask_data: { question: '各大区已确认营收和毛利排名是多少？' },
    ask_doc: { question: '一线城市普通员工差旅住宿报销标准是多少？' },
    search_documents: { query: '差旅住宿标准', top_k: '5' },
    run_readonly_sql: { sql: "SELECT region, ROUND(SUM(revenue), 2) AS total_rev FROM demo_biz.sales_orders WHERE status = 'completed' GROUP BY region ORDER BY total_rev DESC LIMIT 5" },
    list_tables: {},
  };
  const preset = defaults[t.name] || {};
  for (const key of Object.keys(t.inputSchema?.properties || {})) {
    toolArgs[key] = preset[key] ?? '';
  }
}

async function discoverTools() {
  if (!activeGroup.value) return;
  loadingTools.value = true;
  try {
    const r = await fetch(mcpEndpointUrl.value, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${activeGroup.value.api_key}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    });
    const json = await r.json();
    discoveredTools.value = json?.result?.tools || [];
    if (discoveredTools.value.length && !discoveredTools.value.some((t) => t.name === selectedToolName.value)) {
      selectMcpTool(discoveredTools.value[0]);
    }
  } catch (err) {
    ElMessage.error(`探测 MCP 工具失败：${err.message}`);
  } finally {
    loadingTools.value = false;
  }
}

async function callSelectedTool() {
  if (!activeGroup.value || !selectedTool.value) return;
  callingTool.value = true;
  rpcResponse.value = null;
  rpcError.value = false;
  const started = Date.now();
  try {
    const cleanArgs = {};
    for (const [k, v] of Object.entries(toolArgs)) {
      if (v === '' || v === null || v === undefined) continue;
      const schemaType = selectedTool.value.inputSchema?.properties?.[k]?.type;
      cleanArgs[k] = schemaType === 'integer' ? Number(v) : v;
    }
    const r = await fetch(mcpEndpointUrl.value, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${activeGroup.value.api_key}` },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: Date.now(),
        method: 'tools/call',
        params: { name: selectedTool.value.name, arguments: cleanArgs },
      }),
    });
    rpcLatency.value = Date.now() - started;
    rpcResponse.value = await r.json();
    rpcError.value = Boolean(rpcResponse.value?.error || rpcResponse.value?.result?.isError);
    await loadGroupLogs();
  } catch (err) {
    rpcLatency.value = Date.now() - started;
    rpcError.value = true;
    rpcResponse.value = { error: { code: -1, message: err.message } };
  } finally {
    callingTool.value = false;
  }
}

async function loadGroupLogs() {
  if (!activeGroup.value) return;
  groupLogs.value = await api.get(`/api/projects/${store.activeProjectId}/publish-groups/${activeGroup.value.id}/logs`).catch(() => []);
}

async function openLogsTab() {
  detailTab.value = 'logs';
  await loadGroupLogs();
}

async function enterGroup(g) {
  activeGroup.value = g;
  detailTab.value = 'tools';
  rpcResponse.value = null;
  rpcLatency.value = 0;
  discoveredTools.value = [];
  selectedToolName.value = '';
  await Promise.all([discoverTools(), loadGroupLogs()]);
}

function exitGroup() {
  activeGroup.value = null;
  loadAll();
}

// Client Integration Snippets
const clientLang = ref('neigong');
const clientTabs = [
  { key: 'neigong', label: '内功台 / Octop' },
  { key: 'cursor', label: 'Cursor / Claude' },
  { key: 'curl', label: 'cURL (JSON-RPC)' },
  { key: 'python', label: 'Python MCP SDK' },
];

const activeSnippet = computed(() => {
  const url = mcpEndpointUrl.value;
  const key = activeGroup.value?.api_key || 'ngk_your_token';
  const slug = String(activeGroup.value?.name || 'neigong-data').replace(/\s+/g, '-');
  if (clientLang.value === 'neigong') {
    return JSON.stringify({
      name: activeGroup.value?.name || 'NeiGong-Data MCP',
      transport: 'streamable-http',
      url,
      headers: {
        Authorization: `Bearer ${key}`,
      },
    }, null, 2);
  }
  if (clientLang.value === 'cursor') {
    return JSON.stringify({
      mcpServers: {
        [slug]: {
          type: 'http',
          url,
          headers: {
            Authorization: `Bearer ${key}`,
          },
        },
      },
    }, null, 2);
  }
  if (clientLang.value === 'curl') {
    return `# 1. 探测已授权 MCP 工具列表 (tools/list)
curl -X POST "${url}" \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer ${key}" \\
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'

# 2. 调用智能混合问答工具 (tools/call)
curl -X POST "${url}" \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer ${key}" \\
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"ask_hybrid","arguments":{"question":"各大区已确认营收排名如何？"}}}'`;
  }
  return `import asyncio
from mcp import ClientSession
from mcp.client.streamable_http import streamablehttp_client

async def main():
    url = "${url}"
    headers = {"Authorization": "Bearer ${key}"}
    async with streamablehttp_client(url, headers=headers) as (read, write, _):
        async with ClientSession(read, write) as session:
            await session.initialize()
            tools = await session.list_tools()
            print("Discovered tools:", [t.name for t in tools.tools])
            res = await session.call_tool("ask_hybrid", {"question": "各大区已确认营收排名如何？"})
            print(res.content[0].text)

asyncio.run(main())`;
});

// Create / Edit / Rotate / Delete
const groupSheet = reactive({ visible: false, editingId: '' });
const savingGroup = ref(false);
const groupForm = reactive({ name: '', description: '', allowed_modes: ['ask_data', 'ask_doc'], bound_datasource_ids: [], bound_kb_ids: [], is_enabled: true });
const issuedKeyModal = reactive({ visible: false, name: '', apiKey: '', groupObj: null });

function openGroupSheet(g) {
  if (g) {
    groupSheet.editingId = g.id;
    Object.assign(groupForm, {
      name: g.name,
      description: g.description || '',
      allowed_modes: [...(g.allowed_modes_json || ['ask_data', 'ask_doc'])],
      bound_datasource_ids: [...(g.bound_datasource_ids_json || [])],
      bound_kb_ids: [...(g.bound_kb_ids_json || [])],
      is_enabled: g.is_enabled !== false,
    });
  } else {
    groupSheet.editingId = '';
    Object.assign(groupForm, { name: '', description: '', allowed_modes: ['ask_data', 'ask_doc'], bound_datasource_ids: [], bound_kb_ids: [], is_enabled: true });
  }
  groupSheet.visible = true;
}

async function submitGroup() {
  if (!groupForm.name.trim()) return ElMessage.warning('请填写 MCP 服务名称');
  if (!groupForm.allowed_modes.length) return ElMessage.warning('请至少勾选一组工具');
  savingGroup.value = true;
  try {
    if (groupSheet.editingId) {
      await api.put(`/api/projects/${store.activeProjectId}/publish-groups/${groupSheet.editingId}`, { ...groupForm });
      ElMessage.success('MCP 服务授权已更新');
      groupSheet.visible = false;
      await loadAll();
      if (activeGroup.value) await discoverTools();
    } else {
      const created = await api.post(`/api/projects/${store.activeProjectId}/publish-groups`, { ...groupForm });
      groupSheet.visible = false;
      await loadAll();
      issuedKeyModal.name = created.name;
      issuedKeyModal.apiKey = created.api_key;
      issuedKeyModal.groupObj = created;
      issuedKeyModal.visible = true;
    }
  } catch (err) {
    ElMessage.error(err.message);
  } finally {
    savingGroup.value = false;
  }
}

function openIssuedGroup() {
  issuedKeyModal.visible = false;
  if (issuedKeyModal.groupObj) enterGroup(issuedKeyModal.groupObj);
}

async function rotateKey(g) {
  const updated = await api.post(`/api/projects/${store.activeProjectId}/publish-groups/${g.id}/rotate-key`, {});
  await loadAll();
  issuedKeyModal.name = updated.name;
  issuedKeyModal.apiKey = updated.api_key;
  issuedKeyModal.groupObj = updated;
  issuedKeyModal.visible = true;
}

async function deleteGroup(g) {
  await api.delete(`/api/projects/${store.activeProjectId}/publish-groups/${g.id}`);
  ElMessage.success('MCP 服务已删除');
  if (activeGroup.value?.id === g.id) activeGroup.value = null;
  await loadAll();
}

onMounted(loadAll);
</script>

<style scoped>
.ng-drill-sep { color: var(--ng-border-strong); }
.ng-pub-list { display: flex; flex-direction: column; gap: 14px; }
.ng-pub-card { cursor: pointer; transition: border-color 0.14s, box-shadow 0.14s; }
.ng-pub-card:hover { border-color: var(--ng-border-strong); box-shadow: var(--ng-shadow-hover); }
.ng-pub-head { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 16px 20px 12px; }
.ng-scope-row { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; padding: 0 20px 14px; }
.ng-scope-lbl { font-size: 11.5px; font-weight: 600; color: var(--ng-ink-muted); }
.ng-scope-sep { color: var(--ng-border-strong); margin: 0 2px; }
.ng-pub-key-area { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.ng-key-code { background: #ffffff; border: 1px solid var(--ng-border); padding: 3px 9px; border-radius: 6px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; color: var(--ng-ink); }
.ng-pub-meta { font-size: 11.5px; color: var(--ng-ink-faint); }

.ng-endpoint-banner { padding: 12px 18px; margin-bottom: 18px; }
.ng-endpoint-grid { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.ng-endpoint-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }

.ng-mcp-split { display: grid; grid-template-columns: 420px minmax(0, 1fr); gap: 16px; align-items: start; }
@media (max-width: 980px) { .ng-mcp-split { grid-template-columns: 1fr; } }

.ng-tool-pills { display: flex; flex-wrap: wrap; gap: 7px; margin-bottom: 14px; }
.ng-tool-pill { border: 1px solid var(--ng-border); background: #ffffff; color: var(--ng-ink-secondary); border-radius: 8px; padding: 6px 11px; font-size: 12px; cursor: pointer; transition: all 0.12s; }
.ng-tool-pill:hover { border-color: var(--ng-border-strong); color: var(--ng-ink); }
.ng-tool-pill.active { background: var(--ng-ink); border-color: var(--ng-ink); color: #ffffff; }
.ng-tool-desc { font-size: 12.5px; line-height: 1.6; color: var(--ng-ink-muted); padding: 10px 12px; border-radius: 8px; background: #fafafa; border: 1px solid var(--ng-border-subtle); margin-bottom: 14px; }

.ng-rpc-visual { display: flex; flex-direction: column; gap: 12px; }
.ng-rpc-text { font-size: 13.5px; line-height: 1.72; color: var(--ng-ink); white-space: pre-wrap; }
.ng-pg-cites { display: flex; flex-wrap: wrap; gap: 6px; }
.ng-error-box { background: #fff1f2; border: 1px solid #fecdd3; color: #be123c; padding: 11px 14px; border-radius: 9px; font-size: 13px; }
.ng-sheet-footer { display: flex; align-items: center; justify-content: space-between; padding-top: 16px; margin-top: 16px; border-top: 1px solid var(--ng-border-subtle); }
.ng-issued-key-box { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 12px 14px; border-radius: 9px; background: #fafafa; border: 1px solid var(--ng-border); }
</style>
