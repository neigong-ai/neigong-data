<template>
  <div class="ng-ask">
    <!-- Editorial Conversation Stream -->
    <div ref="scrollRef" class="ng-ask-stream">
      <!-- Empty Welcome Canvas -->
      <div v-if="!messages.length && !asking" class="ng-ask-empty">
        <div class="ng-empty-mark">N</div>
        <h2>{{ mode === 'auto' ? '直接提问数据与企业制度' : mode === 'ask_data' ? '向业务数据直接提问' : '原件级企业文档问答' }}</h2>
        <p class="ng-empty-sub">
          {{
            mode === 'auto'
              ? '自动识别问题意图：查数自动出表出图、查制度附带原件页码，复合问题一轮同时给出数据与制度依据。'
              : mode === 'ask_data'
                ? '自动检索表语义、业务指标与 SQL 样例，支持多轮追问、SQL 自修复与对话内微调重跑。'
                : '结合章节目录与三路混合检索精读文档，附带可点击核对的高清原件页码角标。'
          }}
        </p>

        <div class="ng-prompt-grid">
          <button
            v-for="q in activePresets"
            :key="q"
            class="ng-prompt-card"
            @click="sendQuestion(q)"
          >
            <span class="ng-prompt-text">{{ q }}</span>
            <span class="ng-prompt-arrow">→</span>
          </button>
        </div>
      </div>

      <!-- Active Conversation Thread -->
      <div v-else class="ng-thread">
        <div v-for="m in messages" :key="m.id" class="ng-turn" :class="m.role">
          <!-- User Turn -->
          <div v-if="m.role === 'user'" class="ng-user-pill">
            {{ m.content }}
          </div>

          <!-- Assistant Editorial Turn -->
          <div v-else class="ng-assistant-turn">
            <!-- Collapsible Live / Completed DSH Agent Trace -->
            <details v-if="m.trace_json?.length || m._streaming" :open="Boolean(m._streaming)" class="ng-trace">
              <summary class="ng-trace-summary">
                <span class="ng-dot" :class="m._streaming ? 'amber' : 'green'"></span>
                <span v-if="m._streaming">DSH Agent 正在推理 · 已执行 {{ m.trace_json?.length || 0 }} 步工具调用</span>
                <span v-else>DSH 推理完成 · {{ m.trace_json.length }} 步工具调用</span>
                <span class="ng-trace-chev">⌄</span>
              </summary>
              <div class="ng-trace-body">
                <div v-for="(step, idx) in (m.trace_json || [])" :key="idx" class="ng-trace-row">
                  <code class="ng-trace-tool">{{ step.tool }}</code>
                  <span class="ng-trace-text">{{ step.summary }}</span>
                  <span v-if="step.duration_ms != null" class="ng-trace-ms ng-mono">{{ step.duration_ms }}ms</span>
                </div>
                <div v-if="m._streaming" class="ng-trace-row" style="color: var(--ng-ink-muted)">
                  <span class="ng-pulse" style="width: 6px; height: 6px"></span>
                  <span>正在调度下一步...</span>
                </div>
              </div>
            </details>

            <!-- Answer Prose -->
            <div v-if="m.content" class="ng-markdown" v-html="renderMd(m.content)"></div>
            <div v-else-if="m._streaming" class="ng-thinking-row">
              <span class="ng-pulse"></span>
              <span>正在流式生成答复...</span>
            </div>

            <!-- Unified Tabbed Artifact Card (Chart / Data Table / Inline Editable SQL) -->
            <div v-if="hasDataArtifact(m)" class="ng-artifact-card">
              <div class="ng-artifact-head">
                <div class="ng-artifact-tabs">
                  <button
                    v-if="m.chart_json && m.chart_json.data?.length"
                    class="ng-artifact-tab"
                    :class="{ active: getArtifactTab(m) === 'chart' }"
                    @click="setArtifactTab(m, 'chart')"
                  >
                    可视化图表
                  </button>
                  <button
                    v-if="m.result_json?.rows?.length"
                    class="ng-artifact-tab"
                    :class="{ active: getArtifactTab(m) === 'table' }"
                    @click="setArtifactTab(m, 'table')"
                  >
                    数据明细 ({{ m.result_json.row_count ?? m.result_json.rowCount ?? m.result_json.rows.length }})
                  </button>
                  <button
                    v-if="m.sql_query"
                    class="ng-artifact-tab"
                    :class="{ active: getArtifactTab(m) === 'sql' }"
                    @click="setArtifactTab(m, 'sql')"
                  >
                    只读 SQL
                  </button>
                </div>

                <div class="ng-artifact-actions">
                  <button v-if="m.sql_query && !m._streaming" class="ng-micro-act" @click="startEditSql(m)">
                    {{ editingSqlId === m.id ? '取消编辑' : '编辑并重跑' }}
                  </button>
                  <button v-if="m.sql_query" class="ng-micro-act" @click="copyText(m.sql_query)">复制 SQL</button>
                  <button
                    v-if="m.sql_query && !m._streaming && store.hasPermission('data_manage')"
                    class="ng-micro-act strong"
                    @click="promoteToExample(m)"
                  >
                    沉淀为样例
                  </button>
                  <button v-if="m.result_json?.rows?.length" class="ng-micro-act" @click="exportCsv(m.result_json)">导出 CSV</button>
                </div>
              </div>

              <!-- Inline SQL Editor Mode -->
              <div v-if="editingSqlId === m.id" class="ng-inline-sql-editor">
                <el-input
                  v-model="editingSqlText"
                  type="textarea"
                  :rows="4"
                  class="ng-mono"
                  placeholder="微调只读 SELECT SQL 后点击立即重跑..."
                />
                <div class="ng-inline-sql-bar">
                  <span style="font-size: 12px; color: var(--ng-ink-muted)">只读护栏生效 · 重跑后自动刷新当前结果表与图表</span>
                  <div class="ng-actions">
                    <el-button size="small" @click="editingSqlId = ''">取消</el-button>
                    <el-button type="primary" size="small" :loading="rerunningSql" @click="submitRerunSql(m)">执行并更新结果</el-button>
                  </div>
                </div>
              </div>

              <div v-else-if="getArtifactTab(m) === 'chart' && m.chart_json?.data?.length">
                <MiniChart :spec="m.chart_json" />
              </div>

              <div v-else-if="getArtifactTab(m) === 'table' && m.result_json?.rows?.length" class="ng-artifact-table">
                <el-table :data="m.result_json.rows.slice(0, 50)" size="small" max-height="300">
                  <el-table-column
                    v-for="col in m.result_json.columns"
                    :key="col"
                    :prop="col"
                    :label="col"
                    min-width="110"
                    show-overflow-tooltip
                  />
                </el-table>
              </div>

              <div v-else-if="m.sql_query" class="ng-artifact-sql">
                <pre class="ng-code-block">{{ m.sql_query }}</pre>
              </div>
            </div>

            <!-- PageIndex Citations -->
            <div v-if="m.citations_json?.length" class="ng-cites">
              <div class="ng-cites-label">PageIndex 原件页码溯源</div>
              <div class="ng-cites-row">
                <button
                  v-for="c in m.citations_json"
                  :key="`${c.document_id}_${c.page_no}_${c.index}`"
                  class="ng-cite-pill"
                  @click="openCitation(c)"
                >
                  <span class="ng-cite-num">{{ c.index }}</span>
                  <span class="ng-cite-file">{{ c.filename }}</span>
                  <span class="ng-cite-page">P{{ c.page_no }}</span>
                </button>
              </div>
            </div>

            <!-- Follow-up Suggestions (only on latest completed assistant message) -->
            <div v-if="!m._streaming && m.followups?.length && isLatestAssistant(m)" class="ng-followups">
              <span class="ng-followups-lbl">继续追问</span>
              <button
                v-for="fq in m.followups"
                :key="fq"
                class="ng-followup-chip"
                @click="sendQuestion(fq)"
              >
                {{ fq }} →
              </button>
            </div>

            <!-- Feedback Bar with Optional Dislike Note -->
            <div v-if="!m._streaming" class="ng-turn-foot">
              <button class="ng-fb-chip" :class="{ active: m.feedback === 'like' }" @click="submitFeedback(m, 'like')">有帮助</button>
              <button class="ng-fb-chip" :class="{ active: m.feedback === 'dislike' }" @click="openDislikeNote(m)">需改进</button>
              <span v-if="m.feedback_note" class="ng-fb-note-preview">备注：{{ m.feedback_note.replace(/^\[resolved\]\s*/, '') }}</span>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- Floating Elevated Composer with Embedded Mode & Source Controls -->
    <div class="ng-composer-dock">
      <div class="ng-composer-box">
        <el-input
          v-model="inputQuestion"
          type="textarea"
          :autosize="{ minRows: 1, maxRows: 5 }"
          resize="none"
          :placeholder="mode === 'auto' ? '直接提问数据或制度，例如：华东大区已确认营收排名如何？预算预警红线是多少？（Enter 发送）' : mode === 'ask_data' ? '向业务数据提问或继续追问，例如：只看排名前 3 的明细（Enter 发送）' : '向文档知识库提问，例如：一线城市普通员工差旅住宿报销标准是多少？（Enter 发送）'"
          @keydown.enter.exact.prevent="sendQuestion()"
        />
        <div class="ng-composer-bar">
          <div class="ng-composer-left">
            <div class="ng-mode-pills">
              <button class="ng-mode-pill" :class="{ active: mode === 'auto' }" @click="switchMode('auto')">
                <span class="ng-dot" style="background: #18181b"></span>智能混合
              </button>
              <button class="ng-mode-pill" :class="{ active: mode === 'ask_data' }" @click="switchMode('ask_data')">
                <span class="ng-dot green"></span>仅问数
              </button>
              <button class="ng-mode-pill" :class="{ active: mode === 'ask_doc' }" @click="switchMode('ask_doc')">
                <span class="ng-dot blue"></span>仅问文档
              </button>
            </div>

            <el-select
              v-if="mode === 'ask_data'"
              v-model="selectedDsId"
              size="small"
              class="ng-target-select"
              placeholder="选择数据源"
            >
              <el-option v-for="ds in datasources" :key="ds.id" :label="ds.name" :value="ds.id" />
            </el-select>
            <el-select
              v-else-if="mode === 'ask_doc'"
              v-model="selectedKbId"
              size="small"
              class="ng-target-select"
              placeholder="选择知识库"
            >
              <el-option v-for="kb in knowledgeBases" :key="kb.id" :label="kb.name" :value="kb.id" />
            </el-select>
            <span v-else class="ng-auto-hint">自动协同 {{ datasources.length }} 个数据源 + {{ knowledgeBases.length }} 个知识库</span>
          </div>

          <button v-if="asking" class="ng-stop-btn" @click="stopStreaming">停止生成</button>
          <button v-else class="ng-send-btn" :disabled="!inputQuestion.trim()" @click="sendQuestion()">
            发送 ↵
          </button>
        </div>
      </div>
    </div>

    <!-- Dislike Note Dialog -->
    <el-dialog v-model="dislikeDialog.visible" title="记录改进意见（同步进入项目调优闭环）" width="440px" append-to-body>
      <el-input
        v-model="dislikeDialog.note"
        type="textarea"
        :rows="3"
        placeholder="例如：华东大区口径应包含上海区，或应过滤 pending 待验收订单"
      />
      <template #footer>
        <el-button @click="dislikeDialog.visible = false">取消</el-button>
        <el-button type="primary" @click="confirmDislike">提交改进反馈</el-button>
      </template>
    </el-dialog>

    <!-- Opaque White Original Page Viewer Sheet -->
    <el-drawer
      v-model="citationDrawer.visible"
      :title="`原件核对 · ${citationDrawer.filename}`"
      size="580px"
      append-to-body
    >
      <div v-if="citationDrawer.loading" class="ng-empty">正在加载原件内容...</div>
      <div v-else>
        <div class="ng-sheet-meta" style="justify-content: space-between">
          <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap">
            <span class="ng-status-pill"><span class="ng-dot blue"></span>第 {{ citationDrawer.pageNo }} / {{ citationDrawer.totalPages }} 页</span>
            <span v-if="citationDrawer.heading" class="ng-sheet-heading">{{ citationDrawer.heading }}</span>
          </div>
          <a
            v-if="citationDrawer.hasOriginal"
            class="ng-ghost-btn ng-ghost-btn--bordered"
            :href="`/api/projects/${store.activeProjectId}/documents/${citationDrawer.docId}/download?token=${encodeURIComponent(getToken() || '')}`"
            target="_blank"
            rel="noopener"
            style="text-decoration: none"
          >
            下载原件
          </a>
        </div>

        <div v-if="citationDrawer.hasPageImage" style="margin: 10px 0">
          <div class="ng-segmented">
            <button class="ng-segmented-btn" :class="{ active: citationDrawer.view === 'image' }" @click="citationDrawer.view = 'image'">原件画面</button>
            <button class="ng-segmented-btn" :class="{ active: citationDrawer.view === 'text' }" @click="citationDrawer.view = 'text'">提取文本</button>
          </div>
        </div>

        <div v-if="citationDrawer.pages.length > 1" class="ng-page-pills">
          <button
            v-for="p in citationDrawer.pages"
            :key="p.page"
            class="ng-page-pill"
            :class="{ active: p.page === citationDrawer.pageNo }"
            @click="selectDrawerPage(p)"
          >
            P{{ p.page }}
          </button>
        </div>

        <div v-if="citationDrawer.hasPageImage && citationDrawer.view === 'image'" class="ng-orig-box" style="padding: 12px; background: #f4f4f6; text-align: center">
          <img
            :src="`/api/projects/${store.activeProjectId}/documents/${citationDrawer.docId}/pages/${citationDrawer.pageNo}/image?token=${encodeURIComponent(getToken() || '')}`"
            :alt="`${citationDrawer.filename} 第 ${citationDrawer.pageNo} 页`"
            style="max-width: 100%; height: auto; border-radius: 6px; border: 1px solid var(--ng-border); background: #fff"
          />
        </div>
        <div v-else class="ng-orig-box">
          <pre class="ng-orig-text">{{ citationDrawer.pageContent }}</pre>
        </div>
      </div>
    </el-drawer>
  </div>
</template>

<script setup>
import { computed, nextTick, onMounted, reactive, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import { marked } from 'marked';
import { useAppStore } from '../stores/app.js';
import { api, getToken } from '../api/client.js';
import MiniChart from '../components/MiniChart.vue';

const store = useAppStore();
const mode = ref('auto');
const datasources = ref([]);
const knowledgeBases = ref([]);
const selectedDsId = ref('');
const selectedKbId = ref('');
const presetQuestions = ref([]);
const messages = ref([]);
const inputQuestion = ref('');
const asking = ref(false);
const scrollRef = ref(null);
const artifactTabs = reactive({});
let activeAbort = null;

const docPresets = [
  '一线城市普通员工差旅住宿报销标准是多少？',
  'PageIndex 树状目录推理引擎相比传统切片有什么优势？',
  '项目空间的三角色权限模型分别有哪些职责？',
  '单程超过 4 小时的差旅交通审批要求是什么？',
];

const hybridPresets = [
  '华东大区已确认营收和毛利排名如何？公司规定的预算预警红线是多少？',
  '2026年各月份的营收趋势如何？',
  '一线城市普通员工差旅住宿报销标准是多少？',
  'L4 绝密级字段对外开放有什么脱敏策略？',
];

const activePresets = computed(() => {
  if (mode.value === 'auto') return hybridPresets;
  if (mode.value === 'ask_doc') return docPresets;
  return presetQuestions.value.length
    ? presetQuestions.value
    : ['各大区已确认营收和毛利排名是多少？', '2026年各月份的营收趋势如何？', '各事业部预算、人数和人均产值对比'];
});

function hasDataArtifact(m) {
  return Boolean(m.sql_query || m.result_json?.rows?.length || m.chart_json?.data?.length);
}

function getArtifactTab(m) {
  if (artifactTabs[m.id]) return artifactTabs[m.id];
  if (m.chart_json?.data?.length) return 'chart';
  if (m.result_json?.rows?.length) return 'table';
  return 'sql';
}

function setArtifactTab(m, tab) {
  artifactTabs[m.id] = tab;
}

function isLatestAssistant(m) {
  for (let i = messages.value.length - 1; i >= 0; i--) {
    if (messages.value[i].role === 'assistant') return messages.value[i].id === m.id;
  }
  return false;
}

function renderMd(text) {
  return marked.parse(String(text || ''), { breaks: true });
}

function scrollToBottom() {
  nextTick(() => {
    if (scrollRef.value) {
      scrollRef.value.scrollTop = scrollRef.value.scrollHeight;
    }
  });
}

async function loadSources() {
  if (!store.activeProjectId) return;
  const [ds, kbs, settings] = await Promise.all([
    api.get(`/api/projects/${store.activeProjectId}/datasources`).catch(() => []),
    api.get(`/api/projects/${store.activeProjectId}/knowledge-bases`).catch(() => []),
    api.get(`/api/projects/${store.activeProjectId}/agent-settings`).catch(() => null),
  ]);
  datasources.value = ds || [];
  knowledgeBases.value = kbs || [];
  if (!selectedDsId.value && datasources.value.length) selectedDsId.value = datasources.value[0].id;
  if (!selectedKbId.value && knowledgeBases.value.length) selectedKbId.value = knowledgeBases.value[0].id;
  presetQuestions.value = Array.isArray(settings?.preset_questions_json) ? settings.preset_questions_json : [];
}

let skipNextSessionWatch = false;

async function loadSessionMessages(sessionId) {
  if (!sessionId || !store.activeProjectId) {
    messages.value = [];
    return;
  }
  const sess = store.sessions.find((s) => s.id === sessionId);
  if (sess?.mode) mode.value = sess.mode;
  if (sess?.target_id) {
    if (sess.mode === 'ask_doc') selectedKbId.value = sess.target_id;
    else selectedDsId.value = sess.target_id;
  }
  try {
    const res = await api.get(`/api/projects/${store.activeProjectId}/sessions/${sessionId}/messages`);
    if (res?.session?.mode) mode.value = res.session.mode;
    messages.value = Array.isArray(res) ? res : (Array.isArray(res?.messages) ? res.messages : []);
    scrollToBottom();
  } catch {
    messages.value = [];
  }
}

function switchMode(nextMode) {
  mode.value = nextMode;
  if (store.activeSessionId) {
    store.setActiveSession('');
    messages.value = [];
  }
}

function stopStreaming() {
  if (activeAbort) {
    activeAbort.abort();
    activeAbort = null;
  }
}

async function sendQuestion(presetText) {
  const q = String(presetText ?? inputQuestion.value).trim();
  if (!q || asking.value) return;
  if (!store.activeProjectId) return ElMessage.warning('请先选择项目空间');

  const targetId = mode.value === 'ask_data' ? selectedDsId.value : selectedKbId.value;
  inputQuestion.value = '';
  asking.value = true;
  if (!Array.isArray(messages.value)) messages.value = [];

  messages.value.push({ id: `u_${Date.now()}`, role: 'user', content: q });
  const streamingMsg = reactive({
    id: `a_${Date.now()}`,
    role: 'assistant',
    content: '',
    sql_query: '',
    result_json: null,
    chart_json: null,
    citations_json: [],
    trace_json: [],
    followups: [],
    _streaming: true,
  });
  messages.value.push(streamingMsg);
  scrollToBottom();

  const controller = new AbortController();
  activeAbort = controller;

  try {
    const res = await fetch(`/api/projects/${store.activeProjectId}/ask/stream`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${getToken()}`,
      },
      body: JSON.stringify({
        session_id: store.activeSessionId || undefined,
        mode: mode.value,
        target_id: targetId || undefined,
        datasource_id: selectedDsId.value || undefined,
        kb_id: selectedKbId.value || undefined,
        question: q,
      }),
      signal: controller.signal,
    });

    if (!res.ok || !res.body) {
      throw new Error(`流式接口返回异常 (${res.status})`);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    const handleSseBlock = (block) => {
      let ev = 'message';
      const dataLines = [];
      for (const line of block.split('\n')) {
        if (line.startsWith('event:')) ev = line.slice(6).trim();
        else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
      }
      if (!dataLines.length) return;
      let payload;
      try { payload = JSON.parse(dataLines.join('\n')); } catch { return; }

      if (ev === 'session' && payload.session_id) {
        if (payload.session_id !== store.activeSessionId) {
          skipNextSessionWatch = true;
          store.setActiveSession(payload.session_id);
          store.loadSessions();
        }
      } else if (ev === 'step') {
        streamingMsg.trace_json.push(payload);
        scrollToBottom();
      } else if (ev === 'delta') {
        streamingMsg.content += payload.text || '';
        scrollToBottom();
      } else if (ev === 'artifact') {
        streamingMsg.sql_query = payload.sql_query || '';
        streamingMsg.result_json = payload.result_json || null;
        streamingMsg.chart_json = payload.chart_json || null;
        streamingMsg.citations_json = payload.citations_json || [];
        streamingMsg.followups = payload.followups || [];
        scrollToBottom();
      } else if (ev === 'done' && payload.message) {
        Object.assign(streamingMsg, payload.message, { _streaming: false });
        scrollToBottom();
      } else if (ev === 'error') {
        ElMessage.error(payload.message || '推理异常');
      }
    };

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let idx;
      while ((idx = buffer.indexOf('\n\n')) !== -1) {
        const block = buffer.slice(0, idx).trim();
        buffer = buffer.slice(idx + 2);
        if (block) handleSseBlock(block);
      }
    }
  } catch (err) {
    if (err?.name === 'AbortError') {
      streamingMsg.content += '\n\n*（已手动停止生成）*';
    } else {
      ElMessage.error(err.message || '问答执行失败');
    }
  } finally {
    streamingMsg._streaming = false;
    asking.value = false;
    activeAbort = null;
    await store.loadSessions();
  }
}

// Inline SQL Edit & Re-Run
const editingSqlId = ref('');
const editingSqlText = ref('');
const rerunningSql = ref(false);

function startEditSql(m) {
  if (editingSqlId.value === m.id) {
    editingSqlId.value = '';
    return;
  }
  editingSqlId.value = m.id;
  editingSqlText.value = m.sql_query || '';
  setArtifactTab(m, 'sql');
}

async function submitRerunSql(m) {
  if (!editingSqlText.value.trim()) return ElMessage.warning('SQL 不能为空');
  rerunningSql.value = true;
  try {
    const updated = await api.post(`/api/projects/${store.activeProjectId}/messages/${m.id}/rerun-sql`, {
      sql: editingSqlText.value.trim(),
      datasource_id: selectedDsId.value || undefined,
    });
    m.sql_query = updated.sql_query;
    m.result_json = updated.result_json;
    m.chart_json = updated.chart_json;
    m.trace_json = updated.trace_json;
    editingSqlId.value = '';
    setArtifactTab(m, updated.chart_json?.data?.length ? 'chart' : 'table');
    ElMessage.success('SQL 已重跑并刷新结果');
  } catch (err) {
    ElMessage.error(err.message);
  } finally {
    rerunningSql.value = false;
  }
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    ElMessage.success('已复制 SQL');
  } catch {
    ElMessage.info('请手动复制');
  }
}

function exportCsv(result) {
  const cols = result.columns || [];
  const rows = result.rows || [];
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [cols.map(esc).join(','), ...rows.map((r) => cols.map((c) => esc(r[c])).join(','))];
  const blob = new Blob([`\uFEFF${lines.join('\n')}`], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `neigong-query-${Date.now()}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}

async function promoteToExample(msg) {
  try {
    await api.post(`/api/projects/${store.activeProjectId}/messages/${msg.id}/promote-example`, {
      datasource_id: selectedDsId.value || null,
    });
    ElMessage.success('已沉淀为 Vanna SQL 样例');
  } catch (err) {
    ElMessage.error(err.message);
  }
}

async function submitFeedback(msg, rating, note = '') {
  try {
    await api.post(`/api/projects/${store.activeProjectId}/messages/${msg.id}/feedback`, { feedback: rating, note });
    msg.feedback = rating;
    if (note) msg.feedback_note = note;
    ElMessage.success(rating === 'like' ? '感谢反馈' : '已提交改进反馈至项目调优闭环');
  } catch (err) {
    ElMessage.error(err.message);
  }
}

const dislikeDialog = reactive({ visible: false, msg: null, note: '' });
function openDislikeNote(m) {
  dislikeDialog.msg = m;
  dislikeDialog.note = (m.feedback_note || '').replace(/^\[resolved\]\s*/, '');
  dislikeDialog.visible = true;
}
async function confirmDislike() {
  if (!dislikeDialog.msg) return;
  await submitFeedback(dislikeDialog.msg, 'dislike', dislikeDialog.note.trim());
  dislikeDialog.visible = false;
}

const citationDrawer = reactive({
  visible: false,
  loading: false,
  docId: '',
  filename: '',
  heading: '',
  pageNo: 1,
  totalPages: 1,
  pages: [],
  renderedPages: [],
  hasOriginal: false,
  hasPageImage: false,
  view: 'text',
  pageContent: '',
});

async function openCitation(c) {
  citationDrawer.visible = true;
  citationDrawer.loading = true;
  citationDrawer.docId = c.document_id || '';
  citationDrawer.filename = c.filename || '文档';
  citationDrawer.heading = c.heading || '';
  citationDrawer.pageNo = c.page_no || 1;
  citationDrawer.hasOriginal = false;
  citationDrawer.hasPageImage = false;
  citationDrawer.view = 'text';
  try {
    const doc = await api.get(`/api/projects/${store.activeProjectId}/documents/${c.document_id}`);
    const pages = Array.isArray(doc.pages_json) ? doc.pages_json : [];
    const rendered = Array.isArray(doc.parse_meta_json?.rendered_pages) ? doc.parse_meta_json.rendered_pages : [];
    citationDrawer.pages = pages;
    citationDrawer.renderedPages = rendered;
    citationDrawer.hasOriginal = Boolean(doc.has_original_file);
    citationDrawer.totalPages = pages.length || 1;
    const hit = pages.find((p) => Number(p.page) === Number(c.page_no)) || pages[0];
    citationDrawer.pageContent = hit?.content || c.snippet || '（无页面文本）';
    citationDrawer.heading = hit?.title || c.heading || '';
    citationDrawer.hasPageImage = Boolean(hit?.has_image || rendered.includes(Number(citationDrawer.pageNo)));
    citationDrawer.view = citationDrawer.hasPageImage ? 'image' : 'text';
  } catch {
    citationDrawer.pages = [];
    citationDrawer.pageContent = c.snippet || '加载原件失败';
  } finally {
    citationDrawer.loading = false;
  }
}

function selectDrawerPage(p) {
  citationDrawer.pageNo = p.page;
  citationDrawer.heading = p.title || '';
  citationDrawer.pageContent = p.content || '';
  citationDrawer.hasPageImage = Boolean(p.has_image || citationDrawer.renderedPages.includes(Number(p.page)));
  if (!citationDrawer.hasPageImage) citationDrawer.view = 'text';
}

watch(() => store.activeSessionId, (id) => {
  if (skipNextSessionWatch) {
    skipNextSessionWatch = false;
    return;
  }
  loadSessionMessages(id);
});

onMounted(async () => {
  await loadSources();
  if (store.activeSessionId) {
    await loadSessionMessages(store.activeSessionId);
  }
});
</script>

<style scoped>
.ng-ask {
  display: flex;
  flex-direction: column;
  height: 100%;
  background: var(--ng-bg);
}

.ng-ask-stream {
  flex: 1;
  overflow-y: auto;
  padding: 32px 28px 20px;
}

.ng-ask-empty {
  max-width: 720px;
  margin: 54px auto 0;
  text-align: center;
}

.ng-empty-mark {
  width: 40px;
  height: 40px;
  margin: 0 auto 16px;
  border-radius: 11px;
  background: var(--ng-ink);
  color: #ffffff;
  font-size: 18px;
  font-weight: 700;
  display: flex;
  align-items: center;
  justify-content: center;
}

.ng-ask-empty h2 {
  margin: 0;
  font-size: 26px;
  font-weight: 650;
  letter-spacing: -0.03em;
  color: var(--ng-ink);
}

.ng-empty-sub {
  margin: 10px auto 30px;
  max-width: 540px;
  font-size: 13.5px;
  line-height: 1.7;
  color: var(--ng-ink-muted);
}

.ng-prompt-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
  text-align: left;
}

.ng-prompt-card {
  background: #ffffff;
  border: 1px solid var(--ng-border);
  border-radius: 12px;
  padding: 15px 16px;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  transition: border-color 0.14s, transform 0.14s, box-shadow 0.14s;
}

.ng-prompt-card:hover {
  border-color: var(--ng-ink);
  box-shadow: 0 4px 16px rgba(9, 9, 11, 0.05);
  transform: translateY(-1px);
}

.ng-prompt-text {
  font-size: 13.5px;
  font-weight: 500;
  color: var(--ng-ink);
  line-height: 1.45;
}

.ng-prompt-arrow {
  color: var(--ng-ink-faint);
  font-size: 14px;
}

.ng-prompt-card:hover .ng-prompt-arrow {
  color: var(--ng-ink);
}

.ng-thread {
  max-width: 820px;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: 24px;
}

.ng-turn.user {
  display: flex;
  justify-content: flex-end;
}

.ng-user-pill {
  background: #f0f0f2;
  color: var(--ng-ink);
  padding: 11px 16px;
  border-radius: 16px;
  border-bottom-right-radius: 5px;
  font-size: 14px;
  line-height: 1.6;
  max-width: 78%;
}

.ng-assistant-turn {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.ng-trace {
  align-self: flex-start;
  width: 100%;
}

.ng-trace-summary {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  font-weight: 500;
  color: var(--ng-ink-muted);
  background: #ffffff;
  border: 1px solid var(--ng-border);
  padding: 5px 11px;
  border-radius: 999px;
  cursor: pointer;
  list-style: none;
}

.ng-trace-body {
  margin-top: 8px;
  background: #ffffff;
  border: 1px solid var(--ng-border);
  border-radius: 10px;
  padding: 10px 14px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.ng-trace-row {
  display: flex;
  align-items: baseline;
  gap: 8px;
  font-size: 12px;
}

.ng-trace-tool {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
  color: var(--ng-ink);
  background: var(--ng-subtle);
  padding: 1px 6px;
  border-radius: 4px;
  flex-shrink: 0;
}

.ng-trace-text {
  color: var(--ng-ink-muted);
  flex: 1;
}

.ng-trace-ms {
  font-size: 11px;
  color: var(--ng-ink-faint);
}

.ng-artifact-card {
  background: #ffffff;
  border: 1px solid var(--ng-border);
  border-radius: 14px;
  overflow: hidden;
  box-shadow: 0 2px 10px rgba(9, 9, 11, 0.03);
}

.ng-artifact-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 0 16px;
  border-bottom: 1px solid var(--ng-border-subtle);
  background: #fafafa;
  flex-wrap: wrap;
}

.ng-artifact-tabs {
  display: flex;
  align-items: center;
  gap: 18px;
}

.ng-artifact-tab {
  position: relative;
  border: none;
  background: transparent;
  padding: 11px 0;
  font-size: 12.5px;
  font-weight: 500;
  color: var(--ng-ink-muted);
  cursor: pointer;
}

.ng-artifact-tab.active {
  color: var(--ng-ink);
  font-weight: 600;
}

.ng-artifact-tab.active::after {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  bottom: -1px;
  height: 2px;
  background: var(--ng-ink);
}

.ng-artifact-actions {
  display: flex;
  align-items: center;
  gap: 12px;
}

.ng-micro-act {
  border: none;
  background: transparent;
  font-size: 12px;
  color: var(--ng-ink-muted);
  cursor: pointer;
  padding: 4px 0;
}

.ng-micro-act:hover,
.ng-micro-act.strong {
  color: var(--ng-ink);
  font-weight: 600;
}

.ng-inline-sql-editor {
  padding: 14px 16px;
}

.ng-inline-sql-bar {
  margin-top: 10px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.ng-artifact-table :deep(.el-table) {
  border: none !important;
  border-radius: 0 !important;
}

.ng-artifact-sql {
  padding: 14px 16px;
}

.ng-cites-label {
  font-size: 11.5px;
  font-weight: 600;
  color: var(--ng-ink-muted);
  margin-bottom: 6px;
}

.ng-cites-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.ng-cite-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  border: 1px solid var(--ng-border);
  background: #ffffff;
  color: var(--ng-ink);
  border-radius: 8px;
  padding: 5px 10px;
  font-size: 12px;
  cursor: pointer;
}

.ng-cite-pill:hover {
  border-color: var(--ng-ink);
  background: var(--ng-subtle);
}

.ng-cite-num {
  width: 17px;
  height: 17px;
  border-radius: 4px;
  background: var(--ng-ink);
  color: #ffffff;
  font-size: 10.5px;
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.ng-cite-page {
  font-family: ui-monospace, monospace;
  font-size: 11px;
  color: var(--ng-ink-muted);
}

.ng-followups {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 7px;
  margin-top: 2px;
}

.ng-followups-lbl {
  font-size: 11.5px;
  color: var(--ng-ink-faint);
}

.ng-followup-chip {
  border: 1px solid var(--ng-border);
  background: #ffffff;
  color: var(--ng-ink-secondary);
  border-radius: 999px;
  padding: 4px 11px;
  font-size: 12px;
  cursor: pointer;
  transition: all 0.14s;
}

.ng-followup-chip:hover {
  border-color: var(--ng-ink);
  color: var(--ng-ink);
}

.ng-turn-foot {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.ng-fb-chip {
  border: 1px solid var(--ng-border);
  background: transparent;
  color: var(--ng-ink-muted);
  border-radius: 999px;
  padding: 3px 10px;
  font-size: 11.5px;
  cursor: pointer;
}

.ng-fb-chip:hover,
.ng-fb-chip.active {
  border-color: var(--ng-ink);
  background: var(--ng-ink);
  color: #ffffff;
}

.ng-fb-note-preview {
  font-size: 11.5px;
  color: var(--ng-ink-muted);
}

.ng-thinking-row {
  display: inline-flex;
  align-items: center;
  gap: 9px;
  font-size: 13px;
  color: var(--ng-ink-muted);
}

.ng-pulse {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--ng-ink);
  animation: ngPulse 1.1s infinite ease-in-out;
}

@keyframes ngPulse {
  0%, 100% { opacity: 0.25; transform: scale(0.85); }
  50% { opacity: 1; transform: scale(1.1); }
}

.ng-composer-dock {
  padding: 12px 28px 22px;
  background: linear-gradient(180deg, rgba(250, 250, 250, 0) 0%, #fafafa 28%);
}

.ng-composer-box {
  max-width: 820px;
  margin: 0 auto;
  background: #ffffff;
  border: 1px solid var(--ng-border-strong);
  border-radius: 16px;
  padding: 12px 14px 10px;
  box-shadow: 0 8px 30px rgba(9, 9, 11, 0.06);
}

.ng-composer-box:focus-within {
  border-color: var(--ng-ink);
}

.ng-composer-box :deep(.el-textarea__inner) {
  border: none !important;
  box-shadow: none !important;
  padding: 2px 4px 10px !important;
  font-size: 14px;
  background: transparent;
}

.ng-composer-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding-top: 8px;
  border-top: 1px solid var(--ng-border-subtle);
  flex-wrap: wrap;
}

.ng-composer-left {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.ng-mode-pills {
  display: inline-flex;
  background: var(--ng-subtle);
  padding: 2px;
  border-radius: 8px;
}

.ng-mode-pill {
  border: none;
  background: transparent;
  color: var(--ng-ink-muted);
  font-size: 12px;
  font-weight: 500;
  padding: 4px 10px;
  border-radius: 6px;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.ng-mode-pill.active {
  background: #ffffff;
  color: var(--ng-ink);
  font-weight: 600;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.06);
}

.ng-target-select {
  width: 210px;
}

.ng-target-select :deep(.el-input__wrapper) {
  box-shadow: none !important;
  background: var(--ng-subtle) !important;
  border-radius: 7px !important;
}

.ng-send-btn {
  border: none;
  background: var(--ng-ink);
  color: #ffffff;
  font-size: 12.5px;
  font-weight: 600;
  padding: 7px 15px;
  border-radius: 9px;
  cursor: pointer;
}

.ng-send-btn:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}

.ng-stop-btn {
  border: 1px solid var(--ng-border-strong);
  background: #ffffff;
  color: var(--ng-dot-red);
  font-size: 12.5px;
  font-weight: 600;
  padding: 6px 14px;
  border-radius: 9px;
  cursor: pointer;
}

.ng-sheet-meta {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  margin-bottom: 14px;
}

.ng-sheet-heading {
  font-size: 13px;
  font-weight: 600;
  color: var(--ng-ink);
}

.ng-page-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 14px;
}

.ng-page-pill {
  border: 1px solid var(--ng-border);
  background: #fafafa;
  color: var(--ng-ink-muted);
  border-radius: 6px;
  padding: 3px 9px;
  font-size: 12px;
  font-family: ui-monospace, monospace;
  cursor: pointer;
}

.ng-page-pill.active {
  background: var(--ng-ink);
  border-color: var(--ng-ink);
  color: #ffffff;
  font-weight: 600;
}

.ng-orig-box {
  background: #fafafa;
  border: 1px solid var(--ng-border);
  border-radius: 10px;
  padding: 16px 18px;
}

.ng-orig-text {
  margin: 0;
  white-space: pre-wrap;
  word-break: break-word;
  font-family: var(--el-font-family);
  font-size: 13.5px;
  line-height: 1.75;
  color: var(--ng-ink);
}

.ng-auto-hint {
  font-size: 12px;
  color: var(--ng-ink-muted);
  white-space: nowrap;
}
</style>
