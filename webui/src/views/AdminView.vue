<template>
  <div class="ng-page">
    <div class="ng-page-header">
      <div>
        <h1 class="ng-page-title">系统管理</h1>
        <p class="ng-page-subtitle">管理全站账号、项目空间、模型网关连通性、会话审计与 Token 成本趋势。</p>
      </div>
    </div>

    <div class="ng-tabs">
      <button v-for="t in tabs" :key="t.key" class="ng-tab" :class="{ active: activeTab === t.key }" @click="switchAdminTab(t.key)">
        {{ t.label }}
        <span v-if="tabCount(t.key) !== null" class="ng-tab-count">{{ tabCount(t.key) }}</span>
      </button>
    </div>

    <!-- Tab 1: Users — Crafted Structured List Card -->
    <div v-if="activeTab === 'users'" class="ng-card">
      <div class="ng-card-head">
        <div class="ng-inline-search">
          <el-icon><Search /></el-icon>
          <input v-model="userQuery" placeholder="搜索用户名、姓名或邮箱..." />
        </div>
        <el-button type="primary" size="small" @click="userDialog = true">+ 新建用户</el-button>
      </div>

      <div v-if="!filteredUsers.length" class="ng-empty">未找到匹配的系统账号</div>
      <div v-else class="ng-list">
        <div v-for="u in filteredUsers" :key="u.id" class="ng-list-row">
          <div class="ng-row-id">
            <span class="ng-row-avatar" :class="u.is_admin ? 'ng-row-avatar--dark' : ''">{{ initialOf(u.full_name || u.username) }}</span>
            <div class="ng-row-text">
              <div class="ng-row-title">
                <span>{{ u.full_name || u.username }}</span>
                <span class="ng-chip" :class="u.is_admin ? 'ng-chip--dark' : ''">{{ u.is_admin ? '系统管理员' : '普通用户' }}</span>
                <span v-if="u.id === store.user?.id" class="ng-chip">当前账号</span>
              </div>
              <div class="ng-row-sub">
                <span class="ng-mono">@{{ u.username }}</span>
                <span v-if="u.email">·</span>
                <span v-if="u.email">{{ u.email }}</span>
              </div>
            </div>
          </div>

          <div class="ng-row-meta">
            <span class="ng-chip" :class="u.is_active ? 'ng-chip--green' : 'ng-chip--red'">
              <span class="ng-dot" :class="u.is_active ? 'green' : 'red'"></span>
              {{ u.is_active ? '正常' : '已停用' }}
            </span>
            <div class="ng-row-actions">
              <button class="ng-ghost-btn" @click="openResetPwd(u)">重置密码</button>
              <button class="ng-ghost-btn" @click="toggleUserActive(u)">{{ u.is_active ? '停用' : '启用' }}</button>
              <button v-if="u.id !== store.user?.id" class="ng-ghost-btn ng-ghost-btn--danger" @click="deleteUser(u)">删除</button>
            </div>
          </div>
        </div>
      </div>

      <div class="ng-card-foot">
        <span>共 {{ users.length }} 个账号 · 由管理员直接创建与分配，无外部自助注册入口</span>
      </div>
    </div>

    <!-- Tab 2: Projects — Crafted Structured List Card -->
    <div v-else-if="activeTab === 'projects'" class="ng-card">
      <div class="ng-card-head">
        <div class="ng-inline-search">
          <el-icon><Search /></el-icon>
          <input v-model="projQuery" placeholder="搜索项目名称或说明..." />
        </div>
        <el-button type="primary" size="small" @click="projDialog = true">+ 新建项目</el-button>
      </div>

      <div v-if="!filteredProjects.length" class="ng-empty">暂无匹配的项目空间</div>
      <div v-else class="ng-list">
        <div v-for="p in filteredProjects" :key="p.id" class="ng-list-row">
          <div class="ng-row-id">
            <span class="ng-row-icon ng-row-icon--dark">{{ initialOf(p.name) }}</span>
            <div class="ng-row-text">
              <div class="ng-row-title">
                <span>{{ p.name }}</span>
                <span v-if="p.id === store.activeProjectId" class="ng-chip ng-chip--green">当前空间</span>
              </div>
              <div class="ng-row-sub">
                <span>{{ p.description || '未填写空间用途说明' }}</span>
              </div>
            </div>
          </div>

          <div class="ng-row-meta">
            <div class="ng-stat-pills">
              <span class="ng-chip">{{ p.member_count }} 成员</span>
              <span class="ng-chip">{{ p.datasource_count }} 数据源</span>
              <span class="ng-chip">{{ p.kb_count }} 知识库</span>
            </div>
            <button class="ng-ghost-btn ng-ghost-btn--danger" @click="deleteProject(p)">删除</button>
          </div>
        </div>
      </div>
    </div>

    <!-- Tab 3: Models — Crafted Provider List Card (Zero Horizontal Clip) -->
    <div v-else-if="activeTab === 'models'" class="ng-card">
      <div class="ng-card-head">
        <div class="ng-card-head-title">
          <span>模型网关服务</span>
          <span class="ng-chip">{{ models.length }} 个配置</span>
        </div>
        <el-button type="primary" size="small" @click="openModelSheet">+ 添加模型服务</el-button>
      </div>

      <div v-if="!models.length" class="ng-empty">暂未配置模型服务</div>
      <div v-else class="ng-list">
        <div v-for="m in models" :key="m.id" class="ng-list-row">
          <div class="ng-row-id">
            <span class="ng-row-icon" :class="m.category === 'llm' ? 'ng-row-icon--dark' : ''">
              {{ m.category === 'embedding' ? 'EMB' : 'LLM' }}
            </span>
            <div class="ng-row-text">
              <div class="ng-row-title">
                <span>{{ m.name }}</span>
                <span v-if="m.is_default" class="ng-chip ng-chip--green">
                  <span class="ng-dot green"></span>默认
                </span>
                <span class="ng-chip">{{ m.provider }}</span>
              </div>
              <div class="ng-row-sub">
                <code class="ng-mono">{{ m.model_name }}</code>
                <span>·</span>
                <span class="ng-mono ng-ellipsis-url" :title="m.api_base">{{ m.api_base }}</span>
              </div>
            </div>
          </div>

          <div class="ng-row-actions">
            <el-button size="small" :loading="testingModelId === m.id" @click="testExistingModel(m)">测试连通</el-button>
            <button class="ng-ghost-btn ng-ghost-btn--danger" @click="deleteModel(m)">删除</button>
          </div>
        </div>
      </div>

      <div class="ng-card-foot">
        <span>支持 OpenAI 兼容协议、DeepSeek、通义千问、智谱 GLM 与本地 Ollama 网关</span>
      </div>
    </div>

    <!-- Tab 4: Session Browser — Crafted Audit List Card -->
    <div v-else-if="activeTab === 'sessions'" class="ng-card">
      <div class="ng-card-head">
        <div class="ng-filter-inline">
          <div class="ng-inline-search">
            <el-icon><Search /></el-icon>
            <input v-model="sessFilters.keyword" placeholder="搜索会话标题或用户名..." @keyup.enter="loadSessionsAdmin" />
          </div>
          <el-select v-model="sessFilters.project_id" size="small" clearable placeholder="全部项目" style="width: 165px" @change="loadSessionsAdmin">
            <el-option v-for="p in projects" :key="p.id" :label="p.name" :value="p.id" />
          </el-select>
          <el-select v-model="sessFilters.mode" size="small" clearable placeholder="全部模式" style="width: 115px" @change="loadSessionsAdmin">
            <el-option label="问数据" value="ask_data" />
            <el-option label="问文档" value="ask_doc" />
          </el-select>
          <button class="ng-ghost-btn ng-ghost-btn--bordered" @click="loadSessionsAdmin">筛选</button>
        </div>
        <span class="ng-toolbar-desc">命中 {{ adminSessions.length }} 条会话</span>
      </div>

      <div v-if="!adminSessions.length" class="ng-empty">当前筛选条件下暂无会话记录</div>
      <div v-else class="ng-list">
        <div v-for="s in adminSessions" :key="s.id" class="ng-list-row">
          <div class="ng-row-id">
            <span class="ng-row-avatar" :class="s.mode === 'ask_doc' ? 'ng-row-avatar--blue' : 'ng-row-avatar--emerald'">
              {{ s.mode === 'ask_doc' ? '文' : '数' }}
            </span>
            <div class="ng-row-text">
              <div class="ng-row-title">
                <span>{{ s.title }}</span>
                <span class="ng-chip" :class="s.mode === 'ask_doc' ? 'ng-chip--blue' : 'ng-chip--green'">
                  {{ s.mode === 'ask_doc' ? '问文档' : '问数据' }}
                </span>
              </div>
              <div class="ng-row-sub">
                <span>{{ s.project_name }}</span>
                <span>·</span>
                <span class="ng-mono">@{{ s.username }}</span>
                <span>·</span>
                <span>{{ s.message_count }} 条消息</span>
              </div>
            </div>
          </div>

          <div class="ng-row-actions">
            <button class="ng-ghost-btn ng-ghost-btn--bordered" @click="inspectSession(s)">查看轨迹 →</button>
          </div>
        </div>
      </div>
    </div>

    <!-- Tab 5: Context Insights & ECharts Cost Observability -->
    <div v-else>
      <div class="ng-toolbar">
        <div class="ng-segmented">
          <button class="ng-segmented-btn" :class="{ active: usageDays === '7' }" @click="setUsageDays('7')">近 7 天</button>
          <button class="ng-segmented-btn" :class="{ active: usageDays === '30' }" @click="setUsageDays('30')">近 30 天</button>
          <button class="ng-segmented-btn" :class="{ active: usageDays === 'all' }" @click="setUsageDays('all')">全部累计</button>
        </div>
        <button class="ng-ghost-btn ng-ghost-btn--bordered" @click="loadUsage">刷新数据</button>
      </div>

      <div class="ng-kpi-grid">
        <div class="ng-kpi-card">
          <div class="ng-kpi-label">总推理调用次数</div>
          <div class="ng-kpi-value">{{ usage.summary?.total_calls || 0 }}</div>
          <div class="ng-kpi-hint">含问数、问文档与 MCP 工具调用</div>
        </div>
        <div class="ng-kpi-card">
          <div class="ng-kpi-label">累计 Token 消耗</div>
          <div class="ng-kpi-value">{{ Number(usage.summary?.total_tokens || 0).toLocaleString() }}</div>
          <div class="ng-kpi-hint">Prompt {{ Number(usage.summary?.prompt_tokens || 0).toLocaleString() }} / Completion {{ Number(usage.summary?.completion_tokens || 0).toLocaleString() }}</div>
        </div>
        <div class="ng-kpi-card">
          <div class="ng-kpi-label">平均端到端耗时</div>
          <div class="ng-kpi-value">{{ usage.summary?.avg_latency_ms || 0 }} ms</div>
          <div class="ng-kpi-hint">含工具调度与只读 SQL 执行</div>
        </div>
        <div class="ng-kpi-card">
          <div class="ng-kpi-label">估算 LLM 成本 (USD)</div>
          <div class="ng-kpi-value">${{ Number(usage.summary?.total_cost_usd || 0).toFixed(4) }}</div>
          <div class="ng-kpi-hint">按 Token 实时核算</div>
        </div>
      </div>

      <div class="ng-charts-grid">
        <div class="ng-card">
          <div class="ng-card-head"><span class="ng-card-head-title">每日调用与 Token 消耗趋势</span></div>
          <div class="ng-card-body"><div ref="trendChartEl" class="ng-admin-chart"></div></div>
        </div>
        <div class="ng-card">
          <div class="ng-card-head"><span class="ng-card-head-title">按项目空间 Token 分布</span></div>
          <div class="ng-card-body"><div ref="projChartEl" class="ng-admin-chart"></div></div>
        </div>
      </div>

      <div class="ng-card" style="margin-bottom: 18px">
        <div class="ng-card-head"><span class="ng-card-head-title">按模型与操作维度统计</span></div>
        <div v-if="!(usage.by_model || []).length" class="ng-empty">暂无统计数据</div>
        <div v-else class="ng-list">
          <div v-for="(r, idx) in usage.by_model" :key="idx" class="ng-list-row">
            <div class="ng-row-id">
              <div class="ng-row-text">
                <div class="ng-row-title">
                  <code class="ng-mono">{{ r.model_name }}</code>
                  <span class="ng-chip">{{ r.operation }}</span>
                </div>
              </div>
            </div>
            <div class="ng-row-meta ng-mono" style="font-size: 12.5px">
              <span style="color: var(--ng-ink-muted)">{{ r.calls }} 次</span>
              <span>{{ Number(r.total_tokens || 0).toLocaleString() }} tok</span>
              <strong>${{ Number(r.cost_usd || 0).toFixed(5) }}</strong>
            </div>
          </div>
        </div>
      </div>

      <div class="ng-card">
        <div class="ng-card-head"><span class="ng-card-head-title">最近推理日志</span></div>
        <div v-if="!(usage.recent || []).length" class="ng-empty">暂无推理日志</div>
        <div v-else class="ng-list">
          <div v-for="(r, idx) in usage.recent" :key="idx" class="ng-list-row">
            <div class="ng-row-id">
              <div class="ng-row-text">
                <div class="ng-row-title">
                  <code class="ng-mono" style="font-size: 12.5px">{{ r.model_name }}</code>
                  <span class="ng-chip">{{ r.operation }}</span>
                </div>
                <div class="ng-row-sub ng-mono">
                  <span>Prompt {{ r.prompt_tokens }}</span>
                  <span>·</span>
                  <span>Completion {{ r.completion_tokens }}</span>
                  <span>·</span>
                  <span>{{ String(r.created_at || '').replace('T', ' ').slice(0, 19) }}</span>
                </div>
              </div>
            </div>
            <div class="ng-row-meta">
              <span class="ng-chip ng-mono">{{ r.latency_ms }} ms</span>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- Create User Dialog -->
    <el-dialog v-model="userDialog" title="新建系统账号" width="460px" append-to-body>
      <el-form :model="newUser" label-position="top">
        <el-form-item label="用户名" required><el-input v-model="newUser.username" /></el-form-item>
        <el-form-item label="姓名"><el-input v-model="newUser.full_name" /></el-form-item>
        <el-form-item label="邮箱"><el-input v-model="newUser.email" /></el-form-item>
        <el-form-item label="初始密码（至少 6 位）" required><el-input v-model="newUser.password" type="password" show-password /></el-form-item>
        <el-form-item label="系统角色">
          <el-checkbox v-model="newUser.is_admin">设为系统管理员</el-checkbox>
          <el-checkbox v-model="newUser.can_create_project">允许新建项目</el-checkbox>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="userDialog = false">取消</el-button>
        <el-button type="primary" @click="createUser">创建账号</el-button>
      </template>
    </el-dialog>

    <!-- Reset Password Dialog -->
    <el-dialog v-model="resetDialog.visible" :title="`重置密码 · ${resetDialog.username}`" width="400px" append-to-body>
      <el-input v-model="resetDialog.password" type="password" show-password placeholder="输入新密码（至少 6 位）" />
      <template #footer>
        <el-button @click="resetDialog.visible = false">取消</el-button>
        <el-button type="primary" @click="submitResetPwd">确认重置</el-button>
      </template>
    </el-dialog>

    <!-- Create Project Dialog -->
    <el-dialog v-model="projDialog" title="新建项目空间" width="440px" append-to-body>
      <el-form :model="newProj" label-position="top">
        <el-form-item label="项目名称" required><el-input v-model="newProj.name" /></el-form-item>
        <el-form-item label="说明"><el-input v-model="newProj.description" type="textarea" :rows="3" /></el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="projDialog = false">取消</el-button>
        <el-button type="primary" @click="createProject">创建</el-button>
      </template>
    </el-dialog>

    <!-- Add Model Slide-Over Sheet with Provider Presets & Live Test -->
    <el-drawer v-model="modelSheet" title="添加模型网关服务" size="520px" append-to-body>
      <div class="ng-section-title">快速选择主流模型厂商模板</div>
      <div class="ng-preset-providers">
        <button
          v-for="pr in providerPresets"
          :key="pr.key"
          type="button"
          class="ng-provider-pill"
          :class="{ active: activePresetKey === pr.key }"
          @click="applyModelPreset(pr)"
        >
          {{ pr.label }}
        </button>
      </div>

      <el-form :model="newModel" label-position="top" style="margin-top: 16px">
        <el-form-item label="显示名称" required><el-input v-model="newModel.name" placeholder="例如 DeepSeek-V3" /></el-form-item>
        <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 10px">
          <el-form-item label="模型类型">
            <el-select v-model="newModel.category" style="width: 100%">
              <el-option label="LLM 对话模型" value="llm" />
              <el-option label="Embedding 向量模型" value="embedding" />
            </el-select>
          </el-form-item>
          <el-form-item label="提供方标识"><el-input v-model="newModel.provider" /></el-form-item>
        </div>
        <el-form-item label="模型标识 (model_name)" required><el-input v-model="newModel.model_name" placeholder="deepseek-chat" /></el-form-item>
        <el-form-item label="API Base URL" required><el-input v-model="newModel.api_base" placeholder="https://api.deepseek.com/v1" /></el-form-item>
        <el-form-item label="API Key（本地 Ollama 可留空）"><el-input v-model="newModel.api_key" type="password" show-password /></el-form-item>
        <el-checkbox v-model="newModel.is_default">设为系统默认模型</el-checkbox>

        <div v-if="modelTestBanner.text" class="ng-test-banner" :class="modelTestBanner.ok ? 'ok' : 'err'">
          <span class="ng-dot" :class="modelTestBanner.ok ? 'green' : 'red'"></span>
          <span>{{ modelTestBanner.text }}</span>
        </div>

        <div class="ng-sheet-footer">
          <el-button :loading="testingDraftModel" @click="testDraftModel">测试连通性</el-button>
          <div class="ng-actions">
            <el-button @click="modelSheet = false">取消</el-button>
            <el-button type="primary" @click="createModel">保存模型</el-button>
          </div>
        </div>
      </el-form>
    </el-drawer>

    <!-- Session Inspector Sheet with Promote to SQL Example -->
    <el-drawer v-model="sessionDrawer.visible" :title="`会话轨迹 · ${sessionDrawer.title}`" size="640px" append-to-body>
      <div v-for="m in sessionDrawer.messages" :key="m.id" class="ng-insp-card">
        <div class="ng-insp-head">
          <span class="ng-insp-role">{{ m.role === 'user' ? '用户提问' : 'Agent 答复' }}</span>
          <el-button
            v-if="m.role === 'assistant' && m.sql_query"
            link
            type="primary"
            size="small"
            @click="promoteAdminMsgToExample(m)"
          >
            + 沉淀到项目 SQL 样例
          </el-button>
        </div>
        <div class="ng-insp-body">{{ m.content }}</div>
        <pre v-if="m.sql_query" class="ng-code-block" style="margin-top: 8px">{{ m.sql_query }}</pre>
        <div v-if="m.trace_json?.length" class="ng-insp-trace">
          <div v-for="(t, i) in m.trace_json" :key="i">• <code>{{ t.tool }}</code> — {{ t.summary }}</div>
        </div>
      </div>
    </el-drawer>
  </div>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref } from 'vue';
import { ElMessage } from 'element-plus';
import * as echarts from 'echarts';
import { useAppStore } from '../stores/app.js';
import { api } from '../api/client.js';

const store = useAppStore();
const tabs = [
  { key: 'users', label: '用户管理' },
  { key: 'projects', label: '项目管理' },
  { key: 'models', label: '模型管理' },
  { key: 'sessions', label: '会话浏览器' },
  { key: 'insights', label: '上下文洞察与成本' },
];
const activeTab = ref('users');

const users = ref([]);
const userQuery = ref('');
const projects = ref([]);
const projQuery = ref('');
const models = ref([]);
const adminSessions = ref([]);
const sessFilters = reactive({ keyword: '', project_id: '', mode: '' });
const usageDays = ref('30');
const usage = ref({ summary: {}, daily_trend: [], by_project: [], by_model: [], recent: [] });

const filteredUsers = computed(() => {
  const q = userQuery.value.trim().toLowerCase();
  if (!q) return users.value;
  return users.value.filter((u) => `${u.username} ${u.full_name || ''} ${u.email || ''}`.toLowerCase().includes(q));
});

const filteredProjects = computed(() => {
  const q = projQuery.value.trim().toLowerCase();
  if (!q) return projects.value;
  return projects.value.filter((p) => `${p.name} ${p.description || ''}`.toLowerCase().includes(q));
});

function initialOf(str) {
  return String(str || '?').slice(0, 1).toUpperCase();
}

function tabCount(key) {
  if (key === 'users') return users.value.length;
  if (key === 'projects') return projects.value.length;
  if (key === 'models') return models.value.length;
  if (key === 'sessions') return adminSessions.value.length;
  return null;
}

const trendChartEl = ref(null);
const projChartEl = ref(null);
let trendChart = null;
let projChart = null;

function renderInsightsCharts() {
  nextTick(() => {
    if (trendChartEl.value) {
      if (!trendChart) trendChart = echarts.init(trendChartEl.value);
      const days = usage.value.daily_trend || [];
      trendChart.setOption({
        color: ['#18181b', '#2563eb'],
        tooltip: { trigger: 'axis', backgroundColor: '#09090b', borderWidth: 0, textStyle: { color: '#fafafa', fontSize: 12 } },
        legend: { bottom: 0, icon: 'circle', itemWidth: 8, itemHeight: 8, textStyle: { color: '#71717a', fontSize: 12 } },
        grid: { top: 38, left: 16, right: 20, bottom: 36, containLabel: true },
        xAxis: { type: 'category', data: days.map((d) => d.day), axisLine: { lineStyle: { color: '#e4e4e7' } }, axisLabel: { color: '#71717a', fontSize: 11 } },
        yAxis: [
          { type: 'value', name: 'Token', splitLine: { lineStyle: { color: '#f4f4f5', type: 'dashed' } }, axisLabel: { color: '#71717a', fontSize: 11 } },
          { type: 'value', name: '调用', splitLine: { show: false }, axisLabel: { color: '#71717a', fontSize: 11 } },
        ],
        series: [
          { name: 'Token 消耗', type: 'bar', barMaxWidth: 28, itemStyle: { borderRadius: [4, 4, 0, 0] }, data: days.map((d) => Number(d.total_tokens || 0)) },
          { name: '调用次数', type: 'line', yAxisIndex: 1, smooth: true, lineStyle: { width: 2 }, data: days.map((d) => Number(d.calls || 0)) },
        ],
      }, true);
    }
    if (projChartEl.value) {
      if (!projChart) projChart = echarts.init(projChartEl.value);
      const bp = usage.value.by_project || [];
      projChart.setOption({
        color: ['#18181b'],
        tooltip: { trigger: 'axis', backgroundColor: '#09090b', borderWidth: 0, textStyle: { color: '#fafafa', fontSize: 12 } },
        grid: { top: 16, left: 12, right: 24, bottom: 16, containLabel: true },
        xAxis: { type: 'value', splitLine: { lineStyle: { color: '#f4f4f5', type: 'dashed' } }, axisLabel: { color: '#71717a', fontSize: 11 } },
        yAxis: { type: 'category', data: bp.map((p) => p.project_name), axisLine: { lineStyle: { color: '#e4e4e7' } }, axisLabel: { color: '#3f3f46', fontSize: 12 } },
        series: [{ name: 'Token 消耗', type: 'bar', barMaxWidth: 22, itemStyle: { borderRadius: [0, 4, 4, 0] }, data: bp.map((p) => Number(p.total_tokens || 0)) }],
      }, true);
    }
  });
}

async function loadUsage() {
  usage.value = await api.get(`/api/admin/llm-usage?days=${usageDays.value}`).catch(() => ({ summary: {}, daily_trend: [], by_project: [], by_model: [], recent: [] }));
  if (activeTab.value === 'insights') renderInsightsCharts();
}

function setUsageDays(d) {
  usageDays.value = d;
  loadUsage();
}

async function loadSessionsAdmin() {
  const qs = new URLSearchParams();
  if (sessFilters.keyword.trim()) qs.set('keyword', sessFilters.keyword.trim());
  if (sessFilters.project_id) qs.set('project_id', sessFilters.project_id);
  if (sessFilters.mode) qs.set('mode', sessFilters.mode);
  adminSessions.value = await api.get(`/api/admin/sessions${qs.toString() ? `?${qs}` : ''}`).catch(() => []);
}

async function loadAdmin() {
  const [us, ps, ms] = await Promise.all([
    api.get('/api/admin/users').catch(() => []),
    api.get('/api/projects').catch(() => []),
    api.get('/api/models').catch(() => []),
  ]);
  users.value = us;
  projects.value = ps;
  models.value = ms;
  await Promise.all([loadSessionsAdmin(), loadUsage()]);
}

function switchAdminTab(key) {
  activeTab.value = key;
  if (key === 'insights') {
    trendChart = null;
    projChart = null;
    renderInsightsCharts();
  }
}

const userDialog = ref(false);
const newUser = reactive({ username: '', full_name: '', email: '', password: '', is_admin: false, can_create_project: false });
async function createUser() {
  try {
    await api.post('/api/admin/users', { ...newUser });
    userDialog.value = false;
    Object.assign(newUser, { username: '', full_name: '', email: '', password: '', is_admin: false, can_create_project: false });
    ElMessage.success('用户已创建');
    await loadAdmin();
  } catch (err) { ElMessage.error(err.message); }
}

const resetDialog = reactive({ visible: false, userId: '', username: '', password: '' });
function openResetPwd(row) {
  resetDialog.userId = row.id;
  resetDialog.username = row.username;
  resetDialog.password = '';
  resetDialog.visible = true;
}
async function submitResetPwd() {
  if (!resetDialog.password || resetDialog.password.length < 6) return ElMessage.warning('新密码至少 6 位');
  await api.put(`/api/admin/users/${resetDialog.userId}`, { password: resetDialog.password });
  resetDialog.visible = false;
  ElMessage.success('密码已重置');
}

async function toggleUserActive(row) {
  await api.put(`/api/admin/users/${row.id}`, { is_active: !row.is_active });
  ElMessage.success(row.is_active ? '已停用' : '已启用');
  await loadAdmin();
}

async function deleteUser(row) {
  await api.delete(`/api/admin/users/${row.id}`);
  ElMessage.success('用户已删除');
  await loadAdmin();
}

const projDialog = ref(false);
const newProj = reactive({ name: '', description: '' });
async function createProject() {
  await api.post('/api/projects', { ...newProj });
  projDialog.value = false;
  newProj.name = '';
  newProj.description = '';
  await store.loadWorkspace();
  await loadAdmin();
  ElMessage.success('项目已创建');
}

async function deleteProject(row) {
  await api.delete(`/api/projects/${row.id}`);
  await store.loadWorkspace();
  await loadAdmin();
  ElMessage.success('项目已删除');
}

const providerPresets = [
  { key: 'deepseek', label: 'DeepSeek', provider: 'deepseek', category: 'llm', name: 'DeepSeek-V3', model_name: 'deepseek-chat', api_base: 'https://api.deepseek.com/v1' },
  { key: 'openai', label: 'OpenAI', provider: 'openai', category: 'llm', name: 'GPT-4o', model_name: 'gpt-4o', api_base: 'https://api.openai.com/v1' },
  { key: 'qwen', label: '通义千问', provider: 'dashscope', category: 'llm', name: 'Qwen-Max', model_name: 'qwen-max', api_base: 'https://dashscope.aliyuncs.com/compatible-mode/v1' },
  { key: 'zhipu', label: '智谱 GLM', provider: 'zhipu', category: 'llm', name: 'GLM-4-Plus', model_name: 'glm-4-plus', api_base: 'https://open.bigmodel.cn/api/paas/v4' },
  { key: 'ollama', label: '本地 Ollama', provider: 'ollama', category: 'llm', name: 'Ollama Qwen2.5', model_name: 'qwen2.5:14b', api_base: 'http://127.0.0.1:11434/v1' },
  { key: 'custom', label: '自定义', provider: 'openai-compatible', category: 'llm', name: '', model_name: '', api_base: '' },
];

const modelSheet = ref(false);
const activePresetKey = ref('deepseek');
const newModel = reactive({ name: '', category: 'llm', provider: 'deepseek', model_name: '', api_base: '', api_key: '', is_default: false });
const modelTestBanner = reactive({ ok: false, text: '' });
const testingDraftModel = ref(false);
const testingModelId = ref('');

function applyModelPreset(pr) {
  activePresetKey.value = pr.key;
  modelTestBanner.text = '';
  Object.assign(newModel, { name: pr.name, category: pr.category, provider: pr.provider, model_name: pr.model_name, api_base: pr.api_base });
}

function openModelSheet() {
  applyModelPreset(providerPresets[0]);
  newModel.api_key = '';
  newModel.is_default = false;
  modelSheet.value = true;
}

async function testDraftModel() {
  testingDraftModel.value = true;
  modelTestBanner.text = '';
  try {
    const res = await api.post('/api/admin/models/test', { ...newModel });
    modelTestBanner.ok = true;
    modelTestBanner.text = `连通成功 (${res.latency_ms} ms) · ${res.reply_preview}`;
  } catch (err) {
    modelTestBanner.ok = false;
    modelTestBanner.text = err.message;
  } finally {
    testingDraftModel.value = false;
  }
}

async function testExistingModel(row) {
  testingModelId.value = row.id;
  try {
    const res = await api.post('/api/admin/models/test', { model_id: row.id });
    ElMessage.success(`${row.name} 连通正常 (${res.latency_ms} ms)：${res.reply_preview}`);
  } catch (err) {
    ElMessage.error(err.message);
  } finally {
    testingModelId.value = '';
  }
}

async function createModel() {
  await api.post('/api/admin/models', { ...newModel });
  modelSheet.value = false;
  ElMessage.success('模型已添加');
  await loadAdmin();
}

async function deleteModel(row) {
  await api.delete(`/api/admin/models/${row.id}`);
  ElMessage.success('模型已删除');
  await loadAdmin();
}

const sessionDrawer = reactive({ visible: false, title: '', projectId: '', messages: [] });
async function inspectSession(row) {
  sessionDrawer.title = row.title;
  sessionDrawer.projectId = row.project_id;
  sessionDrawer.messages = await api.get(`/api/admin/sessions/${row.id}/messages`);
  sessionDrawer.visible = true;
}

async function promoteAdminMsgToExample(m) {
  try {
    await api.post(`/api/projects/${sessionDrawer.projectId}/messages/${m.id}/promote-example`, {});
    ElMessage.success('已沉淀到该项目的 Vanna SQL 样例库');
  } catch (err) {
    ElMessage.error(err.message);
  }
}

const onResize = () => {
  trendChart?.resize();
  projChart?.resize();
};

onMounted(() => {
  loadAdmin();
  window.addEventListener('resize', onResize);
});

onBeforeUnmount(() => {
  window.removeEventListener('resize', onResize);
  trendChart?.dispose();
  projChart?.dispose();
});
</script>

<style scoped>
.ng-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; margin-bottom: 16px; }
.ng-toolbar-desc { font-size: 12.5px; color: var(--ng-ink-muted); }
.ng-filter-inline { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.ng-section-title { font-size: 13.5px; font-weight: 600; color: var(--ng-ink); margin-bottom: 10px; }
.ng-stat-pills { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.ng-ellipsis-url { max-width: 340px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

.ng-charts-grid { display: grid; grid-template-columns: 1.35fr 1fr; gap: 16px; margin-bottom: 18px; }
@media (max-width: 960px) { .ng-charts-grid { grid-template-columns: 1fr; } }
.ng-admin-chart { width: 100%; height: 240px; }

.ng-preset-providers { display: flex; flex-wrap: wrap; gap: 8px; }
.ng-provider-pill { border: 1px solid var(--ng-border); background: #ffffff; color: var(--ng-ink-secondary); border-radius: 8px; padding: 6px 12px; font-size: 12.5px; font-weight: 500; cursor: pointer; }
.ng-provider-pill.active { background: var(--ng-ink); border-color: var(--ng-ink); color: #ffffff; }

.ng-test-banner { display: flex; align-items: center; gap: 8px; padding: 10px 13px; border-radius: 9px; font-size: 12.5px; margin-top: 12px; }
.ng-test-banner.ok { background: #f0fdf4; border: 1px solid #bbf7d0; color: #166534; }
.ng-test-banner.err { background: #fff1f2; border: 1px solid #fecdd3; color: #be123c; }

.ng-sheet-footer { display: flex; align-items: center; justify-content: space-between; padding-top: 16px; margin-top: 16px; border-top: 1px solid var(--ng-border-subtle); }

.ng-insp-card { border: 1px solid var(--ng-border); border-radius: 10px; padding: 13px 15px; margin-bottom: 12px; background: #fafafa; }
.ng-insp-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 6px; }
.ng-insp-role { font-size: 11.5px; font-weight: 650; color: var(--ng-ink); }
.ng-insp-body { font-size: 13px; line-height: 1.68; color: var(--ng-ink-secondary); white-space: pre-wrap; }
.ng-insp-trace { margin-top: 8px; padding-top: 8px; border-top: 1px dashed var(--ng-border); font-size: 12px; color: var(--ng-ink-muted); }
</style>
