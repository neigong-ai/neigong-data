<template>
  <div class="ng-page ng-page--narrow">
    <div class="ng-page-header">
      <div>
        <h1 class="ng-page-title">项目设置</h1>
        <p class="ng-page-subtitle">管理空间成员权限、问答引擎偏好与持续调优闭环。</p>
      </div>
    </div>

    <div class="ng-tabs">
      <button class="ng-tab" :class="{ active: tab === 'members' }" @click="tab = 'members'">
        成员与角色 <span class="ng-tab-count">{{ members.length }}</span>
      </button>
      <button class="ng-tab" :class="{ active: tab === 'agent' }" @click="tab = 'agent'">
        Agent 与模型
      </button>
      <button class="ng-tab" :class="{ active: tab === 'feedbacks' }" @click="tab = 'feedbacks'">
        反馈调优 <span class="ng-tab-count">{{ feedbacks.length }}</span>
      </button>
      <button class="ng-tab" :class="{ active: tab === 'general' }" @click="tab = 'general'">
        通用与危险操作
      </button>
    </div>

    <!-- Tab 1: Members — Crafted Structured List Card -->
    <div v-if="tab === 'members'" class="ng-card">
      <div class="ng-card-head">
        <div class="ng-inline-search">
          <el-icon><Search /></el-icon>
          <input v-model="memberQuery" placeholder="搜索成员姓名、账号或邮箱..." />
        </div>
        <el-button v-if="canManageMembers" type="primary" size="small" @click="openAddDrawer">+ 添加成员</el-button>
      </div>

      <div v-if="!filteredMembers.length" class="ng-empty">未找到匹配的成员</div>
      <div v-else class="ng-list">
        <div v-for="m in filteredMembers" :key="m.user_id" class="ng-list-row">
          <div class="ng-row-id">
            <span class="ng-row-avatar" :class="avatarTone(m.role)">{{ memberInitial(m) }}</span>
            <div class="ng-row-text">
              <div class="ng-row-title">
                <span>{{ m.full_name || m.username }}</span>
                <span v-if="m.user_id === store.user?.id" class="ng-chip">当前账号</span>
              </div>
              <div class="ng-row-sub">
                <span class="ng-mono">@{{ m.username }}</span>
                <span v-if="m.email">·</span>
                <span v-if="m.email">{{ m.email }}</span>
              </div>
            </div>
          </div>

          <div class="ng-row-meta">
            <el-select
              v-if="canManageMembers"
              v-model="m.role"
              size="small"
              class="ng-role-select"
              @change="(val) => updateMemberRole(m, val)"
            >
              <el-option label="项目管理员" value="project_admin" />
              <el-option label="项目维护者" value="maintainer" />
              <el-option label="只读成员" value="viewer" />
            </el-select>
            <span v-else class="ng-chip" :class="roleChipTone(m.role)">{{ roleName(m.role) }}</span>

            <button
              v-if="canManageMembers && m.user_id !== store.user?.id"
              class="ng-ghost-btn ng-ghost-btn--danger"
              title="移出本项目"
              @click="removeMember(m)"
            >
              <el-icon><Delete /></el-icon>
              <span>移除</span>
            </button>
            <span v-else-if="canManageMembers" class="ng-self-spacer"></span>
          </div>
        </div>
      </div>

      <div class="ng-card-foot">
        <div class="ng-legend-strip">
          <span><b>项目管理员</b> 成员、发布与空间设置</span>
          <span><b>项目维护者</b> 数据源、语义层与知识库</span>
          <span><b>只读成员</b> 智能问数与文档检索</span>
        </div>
      </div>
    </div>

    <!-- Tab 2: Agent & Model Settings — Vercel/Stripe Split Layout -->
    <div v-else-if="tab === 'agent'" class="ng-split-stack">
      <div class="ng-split">
        <div class="ng-split-aside">
          <h3 class="ng-split-title">推理模型</h3>
          <p class="ng-split-desc">为当前项目指定默认的 LLM 网关；留空时自动沿用系统全局默认模型。</p>
        </div>
        <div class="ng-card">
          <div class="ng-card-body">
            <el-form label-position="top">
              <el-form-item label="默认推理模型" style="margin-bottom: 0">
                <el-select v-model="agentSettings.default_llm_model_id" style="width: 100%" clearable placeholder="跟随系统默认模型" :disabled="!canManageData">
                  <el-option v-for="m in llmModels" :key="m.id" :label="`${m.name} (${m.model_name})`" :value="m.id" />
                </el-select>
              </el-form-item>
            </el-form>
          </div>
          <div v-if="canManageData" class="ng-card-foot">
            <span>修改后立即作用于本项目的问数与文档问答会话</span>
            <el-button type="primary" size="small" :loading="savingAgent" @click="saveAgentSettings">保存配置</el-button>
          </div>
        </div>
      </div>

      <div class="ng-split">
        <div class="ng-split-aside">
          <h3 class="ng-split-title">口径与回复约束</h3>
          <p class="ng-split-desc">向 Agent 注入长期业务约束与输出格式要求，例如默认货币单位、时间口径或结论优先风格。</p>
        </div>
        <div class="ng-card">
          <div class="ng-card-body">
            <el-form label-position="top">
              <el-form-item label="业务规则提示词（System Rules）">
                <el-input v-model="agentSettings.system_rules" type="textarea" :rows="4" :disabled="!canManageData" placeholder="例如：统计营收时默认仅包含 status = 'completed' 的已确认订单" />
              </el-form-item>
              <el-form-item label="回复格式要求（Output Format）" style="margin-bottom: 0">
                <el-input v-model="agentSettings.output_format" type="textarea" :rows="3" :disabled="!canManageData" placeholder="例如：先用一句话给出核心数字结论，再补充维度对比说明" />
              </el-form-item>
            </el-form>
          </div>
          <div v-if="canManageData" class="ng-card-foot">
            <span>每次推理时自动拼入系统上下文</span>
            <el-button type="primary" size="small" :loading="savingAgent" @click="saveAgentSettings">保存配置</el-button>
          </div>
        </div>
      </div>

      <div class="ng-split">
        <div class="ng-split-aside">
          <h3 class="ng-split-title">首页引导问题</h3>
          <p class="ng-split-desc">展示在「智能问答」空白欢迎页的快捷提问示例，每行一条。</p>
        </div>
        <div class="ng-card">
          <div class="ng-card-body">
            <el-input v-model="presetText" type="textarea" :rows="4" :disabled="!canManageData" placeholder="各大区已确认营收和毛利排名是多少？&#10;2026年各月份的营收趋势如何？" />
          </div>
          <div v-if="canManageData" class="ng-card-foot">
            <span>建议保留 3–5 条最具代表性的高频业务问题</span>
            <el-button type="primary" size="small" :loading="savingAgent" @click="saveAgentSettings">保存配置</el-button>
          </div>
        </div>
      </div>
    </div>

    <!-- Tab 3: Feedback Tuning Flywheel -->
    <div v-else-if="tab === 'feedbacks'">
      <div class="ng-fb-toolbar">
        <div class="ng-segmented">
          <button class="ng-segmented-btn" :class="{ active: fbFilter === 'all' }" @click="fbFilter = 'all'">全部 ({{ feedbacks.length }})</button>
          <button class="ng-segmented-btn" :class="{ active: fbFilter === 'dislike' }" @click="fbFilter = 'dislike'">需改进 ({{ feedbacks.filter(f => f.feedback === 'dislike').length }})</button>
          <button class="ng-segmented-btn" :class="{ active: fbFilter === 'like' }" @click="fbFilter = 'like'">有帮助 ({{ feedbacks.filter(f => f.feedback === 'like').length }})</button>
          <button class="ng-segmented-btn" :class="{ active: fbFilter === 'open' }" @click="fbFilter = 'open'">待处理 ({{ feedbacks.filter(f => !f.resolved).length }})</button>
        </div>
        <span class="ng-toolbar-desc">将一线业务点踩沉淀为 SQL 样例或消歧记忆，形成准确度闭环</span>
      </div>

      <div v-if="!filteredFeedbacks.length" class="ng-card ng-empty">当前筛选条件下暂无问答反馈记录</div>
      <div v-else class="ng-fb-list">
        <div v-for="fb in filteredFeedbacks" :key="fb.id" class="ng-card">
          <div class="ng-card-head">
            <div class="ng-fb-head-left">
              <span class="ng-chip" :class="fb.feedback === 'like' ? 'ng-chip--green' : 'ng-chip--red'">
                <span class="ng-dot" :class="fb.feedback === 'like' ? 'green' : 'red'"></span>
                {{ fb.feedback === 'like' ? '有帮助' : '需改进' }}
              </span>
              <span class="ng-chip" :class="fb.resolved ? 'ng-chip--green' : 'ng-chip--amber'">
                {{ fb.resolved ? '已闭环' : '待处理' }}
              </span>
              <strong style="font-size: 13.5px">{{ fb.question || fb.session_title }}</strong>
            </div>
            <span class="ng-mono" style="font-size: 11.5px; color: var(--ng-ink-faint)">
              @{{ fb.username }} · {{ String(fb.created_at || '').replace('T', ' ').slice(0, 16) }}
            </span>
          </div>

          <div class="ng-card-body ng-fb-body">
            <div v-if="fb.clean_note" class="ng-fb-note-box">
              <b>改进意见：</b>{{ fb.clean_note }}
            </div>
            <div class="ng-fb-answer">{{ fb.content }}</div>
            <pre v-if="fb.sql_query" class="ng-code-block">{{ fb.sql_query }}</pre>
          </div>

          <div v-if="canManageData" class="ng-card-foot">
            <div class="ng-actions">
              <button class="ng-ghost-btn ng-ghost-btn--bordered" @click="openSqlExampleFromFeedback(fb)">
                {{ fb.sql_query ? '纠偏并沉淀为 SQL 样例' : '+ 补充标准 SQL 样例' }}
              </button>
              <button class="ng-ghost-btn ng-ghost-btn--bordered" @click="openMemoryFromFeedback(fb)">
                + 转为消歧记忆
              </button>
            </div>
            <el-button size="small" :type="fb.resolved ? 'default' : 'primary'" @click="toggleResolveFeedback(fb)">
              {{ fb.resolved ? '重新打开' : '标记已闭环' }}
            </el-button>
          </div>
        </div>
      </div>
    </div>

    <!-- Tab 4: General Info & Danger Zone — Split Settings Layout -->
    <div v-else class="ng-split-stack">
      <div class="ng-kpi-grid" style="margin-bottom: 0">
        <div class="ng-kpi-card">
          <div class="ng-kpi-label">空间成员</div>
          <div class="ng-kpi-value">{{ members.length }}</div>
          <div class="ng-kpi-hint">按项目独立隔离角色权限</div>
        </div>
        <div class="ng-kpi-card">
          <div class="ng-kpi-label">关联数据源</div>
          <div class="ng-kpi-value">{{ store.activeProject?.datasource_count ?? 0 }}</div>
          <div class="ng-kpi-hint">支持直连库与本地文件库</div>
        </div>
        <div class="ng-kpi-card">
          <div class="ng-kpi-label">文档知识库</div>
          <div class="ng-kpi-value">{{ store.activeProject?.kb_count ?? 0 }}</div>
          <div class="ng-kpi-hint">PageIndex 目录树与页码索引</div>
        </div>
      </div>

      <div class="ng-split">
        <div class="ng-split-aside">
          <h3 class="ng-split-title">空间信息</h3>
          <p class="ng-split-desc">修改当前项目空间的名称与用途说明，所有成员可见。</p>
        </div>
        <div class="ng-card">
          <div class="ng-card-body">
            <el-form :model="projForm" label-position="top">
              <el-form-item label="项目名称"><el-input v-model="projForm.name" :disabled="!canManageMembers" /></el-form-item>
              <el-form-item label="项目说明" style="margin-bottom: 0"><el-input v-model="projForm.description" type="textarea" :rows="3" :disabled="!canManageMembers" /></el-form-item>
            </el-form>
          </div>
          <div v-if="canManageMembers" class="ng-card-foot">
            <span>空间标识：<code class="ng-mono">{{ store.activeProjectId }}</code></span>
            <el-button type="primary" size="small" :loading="savingProj" @click="saveProjInfo">保存修改</el-button>
          </div>
        </div>
      </div>

      <div v-if="store.isAdmin" class="ng-split">
        <div class="ng-split-aside">
          <h3 class="ng-split-title" style="color: #be123c">危险操作</h3>
          <p class="ng-split-desc">永久销毁当前项目空间及其关联元数据，操作不可撤销。</p>
        </div>
        <div class="ng-card ng-danger-card">
          <div class="ng-card-body ng-danger-body">
            <div>
              <strong style="font-size: 13.5px; color: var(--ng-ink)">删除当前项目空间</strong>
              <p style="margin: 4px 0 0; font-size: 12.5px; color: var(--ng-ink-muted)">
                将级联清理数据源连接、语义层指标、文档知识库、发布组密钥与会话记录。
              </p>
            </div>
            <el-button type="danger" plain size="small" @click="deleteProjDialog = true">删除项目</el-button>
          </div>
        </div>
      </div>
    </div>

    <!-- 1-Step Add Member Sheet -->
    <el-drawer v-model="addDrawer.visible" title="添加项目成员" size="460px" append-to-body>
      <div v-if="store.isAdmin" class="ng-segmented" style="margin-bottom: 20px">
        <button class="ng-segmented-btn" :class="{ active: addDrawer.mode === 'existing' }" @click="addDrawer.mode = 'existing'">添加已有用户</button>
        <button class="ng-segmented-btn" :class="{ active: addDrawer.mode === 'create' }" @click="addDrawer.mode = 'create'">新建用户并加入</button>
      </div>

      <el-form v-if="addDrawer.mode === 'existing'" label-position="top">
        <el-form-item label="选择系统用户" required>
          <el-select v-model="addDrawer.userId" filterable style="width: 100%" placeholder="搜索用户名或姓名">
            <el-option v-for="u in candidates" :key="u.id" :label="`${u.full_name || u.username} (@${u.username})`" :value="u.id" />
          </el-select>
        </el-form-item>
        <el-form-item label="分配项目角色" required>
          <el-select v-model="addDrawer.role" style="width: 100%">
            <el-option label="项目管理员 (project_admin)" value="project_admin" />
            <el-option label="项目维护者 (maintainer)" value="maintainer" />
            <el-option label="只读成员 (viewer)" value="viewer" />
          </el-select>
        </el-form-item>
        <el-button type="primary" style="width: 100%" :loading="submittingAdd" @click="submitAddExisting">确认加入项目</el-button>
      </el-form>

      <el-form v-else label-position="top">
        <el-form-item label="登录用户名" required><el-input v-model="addDrawer.newUser.username" placeholder="例如 zhangsan" /></el-form-item>
        <el-form-item label="姓名"><el-input v-model="addDrawer.newUser.full_name" placeholder="例如 张三" /></el-form-item>
        <el-form-item label="邮箱"><el-input v-model="addDrawer.newUser.email" placeholder="zhangsan@company.com" /></el-form-item>
        <el-form-item label="初始密码（至少 6 位）" required><el-input v-model="addDrawer.newUser.password" type="password" show-password placeholder="请设置初始密码" /></el-form-item>
        <el-form-item label="加入当前项目角色" required>
          <el-select v-model="addDrawer.role" style="width: 100%">
            <el-option label="项目管理员 (project_admin)" value="project_admin" />
            <el-option label="项目维护者 (maintainer)" value="maintainer" />
            <el-option label="只读成员 (viewer)" value="viewer" />
          </el-select>
        </el-form-item>
        <el-button type="primary" style="width: 100%" :loading="submittingAdd" @click="submitCreateAndJoin">一步创建账号并加入项目</el-button>
      </el-form>
    </el-drawer>

    <!-- Correct & Promote Feedback into Vanna SQL Example Dialog -->
    <el-dialog v-model="fbSqlModal.visible" title="纠偏并沉淀为标准 SQL 样例" width="600px" append-to-body>
      <el-form :model="fbSqlModal.form" label-position="top">
        <el-form-item label="标准业务问题" required>
          <el-input v-model="fbSqlModal.form.question" placeholder="例如：各区域 Q1 已确认订单营收排名" />
        </el-form-item>
        <el-form-item label="纠偏后的只读 SELECT SQL" required>
          <el-input
            v-model="fbSqlModal.form.sql_query"
            type="textarea"
            :rows="6"
            class="ng-mono"
            placeholder="SELECT ... FROM ... WHERE ..."
          />
        </el-form-item>
        <el-form-item label="口径与纠偏说明" style="margin-bottom: 0">
          <el-input v-model="fbSqlModal.form.explanation" type="textarea" :rows="2" placeholder="说明修正了哪些筛选条件或口径定义" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="fbSqlModal.visible = false">取消</el-button>
        <el-button type="primary" :loading="fbSqlModal.submitting" @click="submitSqlExampleFromFeedback">沉淀至样例库并闭环</el-button>
      </template>
    </el-dialog>

    <!-- Turn Feedback into Disambiguation Memory Dialog -->
    <el-dialog v-model="fbMemModal.visible" title="由反馈沉淀为消歧记忆" width="480px" append-to-body>
      <el-form :model="fbMemModal.form" label-position="top">
        <el-form-item label="用户常见说法" required><el-input v-model="fbMemModal.form.phrase" placeholder="例如：有效营收 / 长三角" /></el-form-item>
        <el-form-item label="标准映射值" required><el-input v-model="fbMemModal.form.canonical_value" placeholder="例如：completed / 华东" /></el-form-item>
        <el-form-item label="目标表"><el-input v-model="fbMemModal.form.target_table" /></el-form-item>
        <el-form-item label="目标列"><el-input v-model="fbMemModal.form.target_column" /></el-form-item>
        <el-form-item label="说明"><el-input v-model="fbMemModal.form.notes" type="textarea" :rows="2" /></el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="fbMemModal.visible = false">取消</el-button>
        <el-button type="primary" @click="submitMemoryFromFeedback">保存并标记反馈闭环</el-button>
      </template>
    </el-dialog>

    <!-- Guarded Project Deletion Dialog -->
    <el-dialog v-model="deleteProjDialog" title="确认删除项目空间" width="440px" append-to-body>
      <p style="margin: 0 0 12px; font-size: 13px; color: var(--ng-ink-secondary)">
        请输入项目名称 <strong>{{ store.activeProject?.name }}</strong> 以确认永久删除：
      </p>
      <el-input v-model="deleteConfirmName" :placeholder="store.activeProject?.name" />
      <template #footer>
        <el-button @click="deleteProjDialog = false">取消</el-button>
        <el-button type="danger" :disabled="deleteConfirmName !== store.activeProject?.name" @click="confirmDeleteProject">确认删除</el-button>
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
const canManageMembers = computed(() => store.hasPermission('member_manage'));
const canManageData = computed(() => store.hasPermission('data_manage'));
const tab = ref('members');
const members = ref([]);
const memberQuery = ref('');
const candidates = ref([]);
const feedbacks = ref([]);
const fbFilter = ref('all');
const llmModels = ref([]);
const projForm = reactive({ name: '', description: '' });
const agentSettings = reactive({ system_rules: '', output_format: '', default_llm_model_id: '' });
const presetText = ref('');
const savingProj = ref(false);
const savingAgent = ref(false);

const filteredMembers = computed(() => {
  const q = memberQuery.value.trim().toLowerCase();
  if (!q) return members.value;
  return members.value.filter((m) =>
    `${m.full_name || ''} ${m.username || ''} ${m.email || ''}`.toLowerCase().includes(q),
  );
});

const filteredFeedbacks = computed(() => {
  if (fbFilter.value === 'dislike') return feedbacks.value.filter((f) => f.feedback === 'dislike');
  if (fbFilter.value === 'like') return feedbacks.value.filter((f) => f.feedback === 'like');
  if (fbFilter.value === 'open') return feedbacks.value.filter((f) => !f.resolved);
  return feedbacks.value;
});

function memberInitial(m) {
  return String(m.full_name || m.username || '?').slice(0, 1).toUpperCase();
}

function avatarTone(role) {
  if (role === 'project_admin') return 'ng-row-avatar--dark';
  if (role === 'maintainer') return 'ng-row-avatar--blue';
  return '';
}

function roleChipTone(role) {
  if (role === 'project_admin') return 'ng-chip--dark';
  if (role === 'maintainer') return 'ng-chip--blue';
  return '';
}

function roleName(code) {
  if (code === 'project_admin') return '项目管理员';
  if (code === 'maintainer') return '项目维护者';
  return '只读成员';
}

async function loadData() {
  const pid = store.activeProjectId;
  if (!pid) return;
  projForm.name = store.activeProject?.name || '';
  projForm.description = store.activeProject?.description || '';
  const [mems, fbs, ms, st] = await Promise.all([
    api.get(`/api/projects/${pid}/members`).catch(() => []),
    api.get(`/api/projects/${pid}/feedbacks`).catch(() => []),
    api.get('/api/models').catch(() => []),
    api.get(`/api/projects/${pid}/agent-settings`).catch(() => ({})),
  ]);
  members.value = mems;
  feedbacks.value = fbs;
  llmModels.value = (ms || []).filter((m) => m.category === 'llm');
  agentSettings.system_rules = st.system_rules || '';
  agentSettings.output_format = st.output_format || '';
  agentSettings.default_llm_model_id = st.default_llm_model_id || '';
  presetText.value = (st.preset_questions_json || []).join('\n');
}

async function saveAgentSettings() {
  savingAgent.value = true;
  try {
    const preset_questions = presetText.value.split('\n').map((s) => s.trim()).filter(Boolean);
    await api.put(`/api/projects/${store.activeProjectId}/agent-settings`, { ...agentSettings, preset_questions });
    ElMessage.success('Agent 与模型配置已保存');
  } catch (err) {
    ElMessage.error(err.message);
  } finally {
    savingAgent.value = false;
  }
}

async function saveProjInfo() {
  savingProj.value = true;
  try {
    await api.put(`/api/projects/${store.activeProjectId}`, { ...projForm });
    await store.loadWorkspace();
    ElMessage.success('项目信息已保存');
  } catch (err) {
    ElMessage.error(err.message);
  } finally {
    savingProj.value = false;
  }
}

const fbSqlModal = reactive({
  visible: false,
  submitting: false,
  fb: null,
  form: { question: '', sql_query: '', explanation: '', datasource_id: null },
});

function openSqlExampleFromFeedback(fb) {
  fbSqlModal.fb = fb;
  fbSqlModal.form = {
    question: fb.question || fb.session_title || '',
    sql_query: fb.sql_query || '',
    explanation: fb.clean_note ? `根据用户反馈纠偏：${fb.clean_note}` : '由反馈调优飞轮核对并沉淀至 Vanna SQL 样例库',
    datasource_id: fb.target_id || null,
  };
  fbSqlModal.visible = true;
}

async function submitSqlExampleFromFeedback() {
  if (!fbSqlModal.form.question.trim() || !fbSqlModal.form.sql_query.trim()) {
    return ElMessage.warning('请填写标准业务问题和只读 SQL 语句');
  }
  fbSqlModal.submitting = true;
  try {
    await api.post(`/api/projects/${store.activeProjectId}/messages/${fbSqlModal.fb.id}/promote-example`, {
      question: fbSqlModal.form.question.trim(),
      sql_query: fbSqlModal.form.sql_query.trim(),
      explanation: fbSqlModal.form.explanation.trim(),
      datasource_id: fbSqlModal.form.datasource_id,
    });
    fbSqlModal.visible = false;
    ElMessage.success('已沉淀至项目 Vanna SQL 样例库并自动标记闭环');
    await loadData();
  } catch (err) {
    ElMessage.error(err.message);
  } finally {
    fbSqlModal.submitting = false;
  }
}

async function toggleResolveFeedback(fb) {
  try {
    const res = await api.post(`/api/projects/${store.activeProjectId}/messages/${fb.id}/resolve-feedback`, {});
    fb.resolved = res.resolved;
    ElMessage.success(res.resolved ? '已标记闭环处理' : '已重新打开');
  } catch (err) {
    ElMessage.error(err.message);
  }
}

const fbMemModal = reactive({ visible: false, fb: null, form: { phrase: '', canonical_value: '', target_table: '', target_column: '', notes: '' } });
function openMemoryFromFeedback(fb) {
  fbMemModal.fb = fb;
  fbMemModal.form = {
    phrase: (fb.question || '').slice(0, 30),
    canonical_value: '',
    target_table: '',
    target_column: '',
    notes: fb.clean_note || `来自问答反馈（会话：${fb.session_title}）`,
  };
  fbMemModal.visible = true;
}
async function submitMemoryFromFeedback() {
  if (!fbMemModal.form.phrase.trim() || !fbMemModal.form.canonical_value.trim()) {
    return ElMessage.warning('请填写用户说法和标准映射值');
  }
  try {
    await api.post(`/api/projects/${store.activeProjectId}/messages/${fbMemModal.fb.id}/promote-memory`, fbMemModal.form);
    fbMemModal.visible = false;
    ElMessage.success('已沉淀为消歧记忆并自动标记反馈闭环');
    await loadData();
  } catch (err) {
    ElMessage.error(err.message);
  }
}

const deleteProjDialog = ref(false);
const deleteConfirmName = ref('');
async function confirmDeleteProject() {
  await api.delete(`/api/projects/${store.activeProjectId}`);
  deleteProjDialog.value = false;
  deleteConfirmName.value = '';
  await store.loadWorkspace();
  ElMessage.success('项目空间已删除');
}

async function updateMemberRole(row, role) {
  try {
    await api.put(`/api/projects/${store.activeProjectId}/members/${row.user_id}`, { role });
    ElMessage.success('成员角色已更新');
  } catch (err) {
    ElMessage.error(err.message);
    await loadData();
  }
}

async function removeMember(row) {
  try {
    await api.delete(`/api/projects/${store.activeProjectId}/members/${row.user_id}`);
    ElMessage.success('成员已移除');
    await loadData();
  } catch (err) {
    ElMessage.error(err.message);
  }
}

const addDrawer = reactive({
  visible: false,
  mode: 'existing',
  userId: '',
  role: 'viewer',
  newUser: { username: '', full_name: '', email: '', password: '' },
});
const submittingAdd = ref(false);

async function openAddDrawer() {
  addDrawer.mode = 'existing';
  addDrawer.userId = '';
  addDrawer.role = 'viewer';
  Object.assign(addDrawer.newUser, { username: '', full_name: '', email: '', password: '' });
  candidates.value = await api.get(`/api/projects/${store.activeProjectId}/member-candidates`).catch(() => []);
  addDrawer.visible = true;
}

async function submitAddExisting() {
  if (!addDrawer.userId) return ElMessage.warning('请选择用户');
  submittingAdd.value = true;
  try {
    await api.post(`/api/projects/${store.activeProjectId}/members`, { user_id: addDrawer.userId, role: addDrawer.role });
    addDrawer.visible = false;
    ElMessage.success('成员已加入');
    await loadData();
  } catch (err) {
    ElMessage.error(err.message);
  } finally {
    submittingAdd.value = false;
  }
}

async function submitCreateAndJoin() {
  const nu = addDrawer.newUser;
  if (!nu.username.trim() || !nu.password || nu.password.length < 6) {
    return ElMessage.warning('请填写用户名和至少 6 位密码');
  }
  submittingAdd.value = true;
  try {
    await api.post('/api/admin/users', {
      username: nu.username.trim(),
      full_name: nu.full_name.trim() || nu.username.trim(),
      email: nu.email.trim(),
      password: nu.password,
      project_id: store.activeProjectId,
      project_role: addDrawer.role,
    });
    addDrawer.visible = false;
    ElMessage.success(`已创建用户 ${nu.username} 并加入项目`);
    await loadData();
  } catch (err) {
    ElMessage.error(err.message);
  } finally {
    submittingAdd.value = false;
  }
}

onMounted(loadData);
</script>

<style scoped>
.ng-role-select {
  width: 132px;
}

.ng-role-select :deep(.el-input__wrapper) {
  background: #fafafa;
  box-shadow: 0 0 0 1px var(--ng-border) inset !important;
  border-radius: 7px !important;
}

.ng-self-spacer {
  display: inline-block;
  width: 62px;
}

.ng-fb-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 14px;
}

.ng-toolbar-desc {
  font-size: 12.5px;
  color: var(--ng-ink-muted);
}

.ng-fb-list {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.ng-fb-head-left {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.ng-fb-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.ng-fb-note-box {
  background: #fffbeb;
  border: 1px solid #fde68a;
  color: #92400e;
  padding: 9px 13px;
  border-radius: 8px;
  font-size: 12.5px;
}

.ng-fb-answer {
  font-size: 13px;
  line-height: 1.65;
  color: var(--ng-ink-secondary);
  white-space: pre-wrap;
}

.ng-danger-card {
  border-color: #fecdd3;
}

.ng-danger-body {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}
</style>
