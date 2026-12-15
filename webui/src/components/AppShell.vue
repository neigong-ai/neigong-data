<template>
  <div class="ng-shell">
    <!-- Light Swiss Monochrome Sidebar -->
    <aside class="ng-rail">
      <!-- Top Brand + ⌘K Trigger -->
      <div class="ng-rail-head">
        <div class="ng-brand" @click="go('/ask')">
          <div class="ng-brand-mark" aria-hidden="true">N</div>
          <span class="ng-brand-name">NeiGong-Data</span>
        </div>
        <button class="ng-cmdk-btn" title="快捷指令 (⌘K)" @click="openCmdK">
          <span>⌘K</span>
        </button>
      </div>

      <!-- Compact Project Switcher -->
      <div class="ng-project-row">
        <el-select
          v-model="selectedProjectId"
          size="small"
          class="ng-proj-select"
          placeholder="选择项目空间"
          @change="handleProjectChange"
        >
          <el-option v-for="p in store.projects" :key="p.id" :label="p.name" :value="p.id" />
        </el-select>
        <button
          v-if="store.isAdmin || store.user?.can_create_project"
          class="ng-rail-icon-btn"
          title="新建项目"
          @click="createProjVisible = true"
        >
          <el-icon><Plus /></el-icon>
        </button>
      </div>

      <!-- Primary New Conversation Action -->
      <button class="ng-new-btn" @click="startNewChat">
        <el-icon><EditPen /></el-icon>
        <span>新建对话</span>
      </button>

      <!-- Scrollable Navigation & Session History -->
      <div class="ng-rail-scroll">
        <div class="ng-rail-label">工作空间</div>
        <nav class="ng-nav">
          <button
            v-for="item in navItems"
            :key="item.path"
            class="ng-nav-item"
            :class="{ active: isNavActive(item.path) }"
            @click="go(item.path)"
          >
            <el-icon class="ng-nav-icon"><component :is="item.icon" /></el-icon>
            <span class="ng-nav-text">{{ item.label }}</span>
          </button>
        </nav>

        <!-- Recent Sessions with Search & Inline Rename -->
        <div class="ng-rail-label" style="margin-top: 16px">
          <span>最近会话</span>
          <span class="ng-rail-count">{{ filteredSessions.length }}</span>
        </div>
        <div v-if="store.sessions.length > 3" class="ng-sess-search-wrap">
          <input v-model="sessionFilter" class="ng-sess-search" placeholder="筛选历史会话..." />
        </div>
        <div class="ng-sessions">
          <div v-if="!filteredSessions.length" class="ng-sessions-empty">暂无匹配会话</div>
          <div
            v-for="s in filteredSessions.slice(0, 15)"
            :key="s.id"
            class="ng-session-row"
            :class="{ active: route.path === '/ask' && store.activeSessionId === s.id }"
            @click="openSession(s)"
          >
            <span class="ng-dot" :class="s.mode === 'ask_doc' ? 'blue' : 'green'"></span>
            <span class="ng-session-title" :title="s.title">{{ s.title }}</span>
            <button class="ng-session-act" title="重命名" @click.stop="renameSession(s)">
              <el-icon><Edit /></el-icon>
            </button>
            <button class="ng-session-del" title="删除会话" @click.stop="deleteSession(s)">
              <el-icon><Delete /></el-icon>
            </button>
          </div>
        </div>
      </div>

      <!-- Minimal Bottom Account & Admin Bar -->
      <div class="ng-rail-footer">
        <button
          v-if="store.isAdmin"
          class="ng-nav-item"
          :class="{ active: route.path === '/admin' }"
          @click="go('/admin')"
        >
          <el-icon class="ng-nav-icon"><Monitor /></el-icon>
          <span class="ng-nav-text">系统管理与洞察</span>
        </button>

        <div class="ng-user-row">
          <div class="ng-avatar">{{ userInitial }}</div>
          <div class="ng-user-info">
            <div class="ng-user-name">{{ store.user?.full_name || store.user?.username }}</div>
            <div class="ng-user-role">{{ roleLabel }}</div>
          </div>
          <el-dropdown trigger="click" placement="top-end" @command="handleUserCmd">
            <button class="ng-rail-icon-btn" title="账号菜单">
              <el-icon><MoreFilled /></el-icon>
            </button>
            <template #dropdown>
              <el-dropdown-menu>
                <el-dropdown-item command="password">修改密码</el-dropdown-item>
                <el-dropdown-item divided command="logout">退出登录</el-dropdown-item>
              </el-dropdown-menu>
            </template>
          </el-dropdown>
        </div>
      </div>
    </aside>

    <!-- Main Studio Canvas -->
    <div class="ng-main">
      <header class="ng-topbar">
        <div class="ng-crumbs">
          <span class="ng-crumb-root">{{ store.activeProject?.name || '未选择项目' }}</span>
          <span class="ng-crumb-slash">/</span>
          <span class="ng-crumb-cur">{{ currentPageTitle }}</span>
        </div>
        <div class="ng-topbar-right">
          <button class="ng-topbar-cmdk" @click="openCmdK">
            <el-icon><Search /></el-icon>
            <span>快速跳转</span>
            <kbd>⌘K</kbd>
          </button>
        </div>
      </header>

      <main class="ng-canvas">
        <router-view :key="`${store.activeProjectId}:${route.fullPath}`" />
      </main>
    </div>

    <!-- Global ⌘K Command Palette -->
    <el-dialog v-model="cmdkVisible" :show-close="false" width="520px" class="ng-cmdk-dialog" append-to-body>
      <template #header>
        <div class="ng-cmdk-input-wrap">
          <el-icon style="color: var(--ng-ink-muted)"><Search /></el-icon>
          <input
            ref="cmdkInputRef"
            v-model="cmdkQuery"
            class="ng-cmdk-input"
            placeholder="搜索页面、项目空间或快捷操作..."
            @keydown.enter.prevent="runFirstCmd"
          />
          <span class="ng-cmdk-esc">ESC</span>
        </div>
      </template>
      <div class="ng-cmdk-list">
        <div v-if="!filteredCommands.length" class="ng-cmdk-empty">没有匹配的指令</div>
        <button
          v-for="cmd in filteredCommands"
          :key="cmd.id"
          class="ng-cmdk-item"
          @click="executeCmd(cmd)"
        >
          <div class="ng-cmdk-item-left">
            <el-icon><component :is="cmd.icon" /></el-icon>
            <span>{{ cmd.label }}</span>
          </div>
          <span class="ng-cmdk-group">{{ cmd.group }}</span>
        </button>
      </div>
    </el-dialog>

    <!-- New Project Dialog -->
    <el-dialog v-model="createProjVisible" title="新建项目空间" width="440px" append-to-body>
      <el-form :model="newProj" label-position="top">
        <el-form-item label="项目名称" required>
          <el-input v-model="newProj.name" placeholder="例如：华东销售经营分析空间" />
        </el-form-item>
        <el-form-item label="项目说明">
          <el-input v-model="newProj.description" type="textarea" :rows="3" placeholder="简述该空间关联的数据源与知识库用途" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="createProjVisible = false">取消</el-button>
        <el-button type="primary" :loading="savingProj" @click="submitCreateProject">创建并切换</el-button>
      </template>
    </el-dialog>

    <!-- Change Password Dialog -->
    <el-dialog v-model="pwdVisible" title="修改登录密码" width="420px" append-to-body>
      <el-form :model="pwdForm" label-position="top">
        <el-form-item label="当前密码" required>
          <el-input v-model="pwdForm.old_password" type="password" show-password />
        </el-form-item>
        <el-form-item label="新密码（至少 6 位）" required>
          <el-input v-model="pwdForm.new_password" type="password" show-password />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="pwdVisible = false">取消</el-button>
        <el-button type="primary" :loading="savingPwd" @click="submitChangePassword">保存新密码</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { useAppStore } from '../stores/app.js';
import { api } from '../api/client.js';

const route = useRoute();
const router = useRouter();
const store = useAppStore();

const selectedProjectId = ref(store.activeProjectId);
watch(() => store.activeProjectId, (val) => { selectedProjectId.value = val; });

const sessionFilter = ref('');
const filteredSessions = computed(() => {
  const q = sessionFilter.value.trim().toLowerCase();
  if (!q) return store.sessions;
  return store.sessions.filter((s) => String(s.title || '').toLowerCase().includes(q));
});

async function renameSession(s) {
  const next = window.prompt('重命名会话标题', s.title);
  if (next == null || !next.trim() || next.trim() === s.title) return;
  try {
    await api.patch(`/api/projects/${store.activeProjectId}/sessions/${s.id}`, { title: next.trim() });
    await store.loadSessions();
    ElMessage.success('会话标题已更新');
  } catch (err) {
    ElMessage.error(err.message);
  }
}

const navItems = computed(() => [
  { path: '/ask', label: '智能问答', icon: 'ChatDotRound' },
  { path: '/datasources', label: '数据源', icon: 'Coin' },
  { path: '/knowledge', label: '文档知识库', icon: 'FolderOpened' },
  { path: '/mcp', label: 'MCP 服务发布', icon: 'Connection' },
  { path: '/settings', label: '项目设置', icon: 'Setting' },
]);

const currentPageTitle = computed(() => {
  if (route.path.startsWith('/ext/')) {
    const ext = store.extensionApps.find((a) => a.id === route.params.extId);
    return ext?.title?.zh || ext?.title?.en || '扩展应用';
  }
  return route.meta?.title || '工作台';
});

const userInitial = computed(() => {
  const n = store.user?.full_name || store.user?.username || 'U';
  return String(n).slice(0, 1).toUpperCase();
});

const roleLabel = computed(() => {
  if (store.isAdmin) return '系统管理员';
  const r = store.activeProject?.my_role;
  if (r === 'project_admin') return '项目管理员';
  if (r === 'maintainer') return '项目维护者';
  return '只读成员';
});

function isNavActive(path) {
  return route.path === path;
}

function go(path) {
  router.push(path);
}

function startNewChat() {
  store.setActiveSession('');
  router.push('/ask');
}

function openSession(s) {
  store.setActiveSession(s.id);
  router.push('/ask');
}

async function deleteSession(s) {
  try {
    await api.delete(`/api/projects/${store.activeProjectId}/sessions/${s.id}`);
    if (store.activeSessionId === s.id) store.setActiveSession('');
    await store.loadSessions();
    ElMessage.success('会话已删除');
  } catch (err) {
    ElMessage.error(err.message);
  }
}

async function handleProjectChange(pid) {
  await store.switchProject(pid);
}

// ⌘K Command Palette
const cmdkVisible = ref(false);
const cmdkQuery = ref('');
const cmdkInputRef = ref(null);

function openCmdK() {
  cmdkQuery.value = '';
  cmdkVisible.value = true;
  nextTick(() => cmdkInputRef.value?.focus());
}

const allCommands = computed(() => {
  const list = [
    { id: 'new_chat', label: '新建智能问答会话', group: '快捷操作', icon: 'EditPen', run: () => startNewChat() },
    ...navItems.value.map((n) => ({ id: `nav_${n.path}`, label: `前往 ${n.label}`, group: '页面导航', icon: n.icon, run: () => go(n.path) })),
    ...store.visibleExtensionApps.map((e) => ({
      id: `ext_${e.id}`,
      label: `打开扩展 · ${e.title?.zh || e.id}`,
      group: '扩展应用',
      icon: e.icon || 'Grid',
      run: () => go(`/ext/${e.id}`),
    })),
    ...store.projects.map((p) => ({
      id: `proj_${p.id}`,
      label: `切换项目 · ${p.name}`,
      group: '项目空间',
      icon: 'Folder',
      run: () => handleProjectChange(p.id),
    })),
  ];
  if (store.isAdmin) {
    list.push({ id: 'nav_admin', label: '前往 系统管理与洞察', group: '管理后台', icon: 'Monitor', run: () => go('/admin') });
  }
  return list;
});

const filteredCommands = computed(() => {
  const q = cmdkQuery.value.trim().toLowerCase();
  if (!q) return allCommands.value;
  return allCommands.value.filter((c) => c.label.toLowerCase().includes(q) || c.group.toLowerCase().includes(q));
});

function executeCmd(cmd) {
  cmdkVisible.value = false;
  cmd.run();
}

function runFirstCmd() {
  if (filteredCommands.value.length) executeCmd(filteredCommands.value[0]);
}

function onGlobalKeydown(e) {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    if (cmdkVisible.value) cmdkVisible.value = false;
    else openCmdK();
  }
}

onMounted(() => window.addEventListener('keydown', onGlobalKeydown));
onBeforeUnmount(() => window.removeEventListener('keydown', onGlobalKeydown));

// New Project
const createProjVisible = ref(false);
const savingProj = ref(false);
const newProj = reactive({ name: '', description: '' });

async function submitCreateProject() {
  if (!newProj.name.trim()) return ElMessage.warning('请输入项目名称');
  savingProj.value = true;
  try {
    const created = await api.post('/api/projects', { name: newProj.name.trim(), description: newProj.description.trim() });
    await store.loadWorkspace();
    await store.switchProject(created.id);
    newProj.name = '';
    newProj.description = '';
    createProjVisible.value = false;
    ElMessage.success('项目已创建');
  } catch (err) {
    ElMessage.error(err.message);
  } finally {
    savingProj.value = false;
  }
}

// Change Password
const pwdVisible = ref(false);
const savingPwd = ref(false);
const pwdForm = reactive({ old_password: '', new_password: '' });

function handleUserCmd(cmd) {
  if (cmd === 'password') {
    pwdForm.old_password = '';
    pwdForm.new_password = '';
    pwdVisible.value = true;
  } else if (cmd === 'logout') {
    store.logout();
    router.push('/login');
  }
}

async function submitChangePassword() {
  if (!pwdForm.old_password || pwdForm.new_password.length < 6) {
    return ElMessage.warning('请输入当前密码与至少 6 位的新密码');
  }
  savingPwd.value = true;
  try {
    await api.post('/api/auth/change-password', pwdForm);
    pwdVisible.value = false;
    ElMessage.success('密码已更新');
  } catch (err) {
    ElMessage.error(err.message);
  } finally {
    savingPwd.value = false;
  }
}
</script>

<style scoped>
.ng-shell {
  display: flex;
  height: 100vh;
  width: 100vw;
  overflow: hidden;
  background: var(--ng-bg);
}

.ng-rail {
  width: 240px;
  min-width: 240px;
  background: var(--ng-rail);
  border-right: 1px solid var(--ng-border);
  display: flex;
  flex-direction: column;
  padding: 12px 10px 10px;
  user-select: none;
}

.ng-rail-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 4px 6px 10px;
}

.ng-brand {
  display: flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
}

.ng-brand-mark {
  width: 24px;
  height: 24px;
  border-radius: 6px;
  background: var(--ng-ink);
  color: #ffffff;
  font-size: 13px;
  font-weight: 700;
  display: flex;
  align-items: center;
  justify-content: center;
}

.ng-brand-name {
  font-size: 14px;
  font-weight: 650;
  letter-spacing: -0.02em;
  color: var(--ng-ink);
}

.ng-cmdk-btn {
  border: 1px solid var(--ng-border);
  background: #ffffff;
  color: var(--ng-ink-muted);
  border-radius: 6px;
  padding: 2px 7px;
  font-size: 11px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  cursor: pointer;
  transition: all 0.14s;
}

.ng-cmdk-btn:hover {
  color: var(--ng-ink);
  border-color: var(--ng-border-strong);
}

.ng-project-row {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 8px;
}

.ng-proj-select {
  flex: 1;
}

.ng-proj-select :deep(.el-input__wrapper) {
  background-color: #ffffff !important;
  box-shadow: 0 0 0 1px var(--ng-border) inset !important;
}

.ng-rail-icon-btn {
  width: 28px;
  height: 28px;
  border-radius: 7px;
  border: 1px solid var(--ng-border);
  background: #ffffff;
  color: var(--ng-ink-muted);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: all 0.14s;
}

.ng-rail-icon-btn:hover {
  color: var(--ng-ink);
  border-color: var(--ng-border-strong);
}

.ng-new-btn {
  width: 100%;
  height: 34px;
  border-radius: 8px;
  border: none;
  background: var(--ng-ink);
  color: #ffffff;
  font-size: 13px;
  font-weight: 500;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  cursor: pointer;
  margin-bottom: 14px;
  transition: background 0.14s;
}

.ng-new-btn:hover {
  background: var(--ng-primary-hover);
}

.ng-rail-scroll {
  flex: 1;
  overflow-y: auto;
  padding-right: 2px;
}

.ng-rail-label {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 11px;
  font-weight: 600;
  color: var(--ng-ink-faint);
  padding: 4px 8px 6px;
  letter-spacing: 0.02em;
}

.ng-rail-count {
  font-variant-numeric: tabular-nums;
}

.ng-nav {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.ng-nav-item {
  width: 100%;
  border: none;
  background: transparent;
  color: var(--ng-ink-secondary);
  font-size: 13px;
  font-weight: 500;
  padding: 7px 9px;
  border-radius: 7px;
  display: flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
  text-align: left;
  transition: background 0.12s, color 0.12s;
}

.ng-nav-item:hover {
  background: rgba(9, 9, 11, 0.045);
  color: var(--ng-ink);
}

.ng-nav-item.active {
  background: #ffffff;
  color: var(--ng-ink);
  font-weight: 600;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.06), 0 0 0 1px rgba(0, 0, 0, 0.04);
}

.ng-nav-icon {
  font-size: 14.5px;
  opacity: 0.78;
}

.ng-nav-item.active .ng-nav-icon {
  opacity: 1;
}

.ng-nav-text {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ng-ext-badge {
  font-size: 9.5px;
  font-weight: 600;
  color: var(--ng-ink-muted);
  background: #e4e4e7;
  padding: 1px 5px;
  border-radius: 4px;
}

.ng-sessions {
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.ng-sessions-empty {
  font-size: 12px;
  color: var(--ng-ink-faint);
  padding: 6px 9px;
}

.ng-session-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 9px;
  border-radius: 7px;
  cursor: pointer;
  color: var(--ng-ink-muted);
  font-size: 12.5px;
  transition: background 0.12s, color 0.12s;
}

.ng-session-row:hover {
  background: rgba(9, 9, 11, 0.045);
  color: var(--ng-ink);
}

.ng-session-row.active {
  background: #ffffff;
  color: var(--ng-ink);
  font-weight: 500;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.05);
}

.ng-session-title {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ng-session-act,
.ng-session-del {
  opacity: 0;
  border: none;
  background: transparent;
  color: var(--ng-ink-faint);
  cursor: pointer;
  padding: 2px;
  display: inline-flex;
}

.ng-session-row:hover .ng-session-act,
.ng-session-row:hover .ng-session-del {
  opacity: 1;
}

.ng-session-act:hover {
  color: var(--ng-ink);
}

.ng-session-del:hover {
  color: var(--ng-dot-red);
}

.ng-sess-search-wrap {
  padding: 0 4px 6px;
}

.ng-sess-search {
  width: 100%;
  border: 1px solid var(--ng-border);
  background: #ffffff;
  border-radius: 6px;
  padding: 4px 8px;
  font-size: 11.5px;
  color: var(--ng-ink);
  outline: none;
}

.ng-sess-search:focus {
  border-color: var(--ng-ink);
}

.ng-rail-footer {
  border-top: 1px solid var(--ng-border);
  padding-top: 8px;
  margin-top: 8px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.ng-user-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 6px;
  border-radius: 8px;
}

.ng-avatar {
  width: 28px;
  height: 28px;
  border-radius: 999px;
  background: #e4e4e7;
  color: var(--ng-ink);
  font-size: 12px;
  font-weight: 650;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.ng-user-info {
  flex: 1;
  min-width: 0;
}

.ng-user-name {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--ng-ink);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ng-user-role {
  font-size: 11px;
  color: var(--ng-ink-muted);
}

/* Main Workspace */
.ng-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  height: 100vh;
  overflow: hidden;
  background: var(--ng-bg);
}

.ng-topbar {
  height: 48px;
  min-height: 48px;
  background: rgba(250, 250, 250, 0.85);
  backdrop-filter: blur(8px);
  border-bottom: 1px solid var(--ng-border);
  padding: 0 28px;
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.ng-crumbs {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
}

.ng-crumb-root {
  color: var(--ng-ink-muted);
}

.ng-crumb-slash {
  color: var(--ng-border-strong);
}

.ng-crumb-cur {
  color: var(--ng-ink);
  font-weight: 600;
}

.ng-topbar-right {
  display: flex;
  align-items: center;
  gap: 8px;
}

.ng-topbar-cmdk {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: 28px;
  padding: 0 9px;
  border-radius: 7px;
  border: 1px solid var(--ng-border);
  background: #ffffff;
  color: var(--ng-ink-muted);
  font-size: 12px;
  cursor: pointer;
  transition: all 0.14s;
}

.ng-topbar-cmdk:hover {
  border-color: var(--ng-border-strong);
  color: var(--ng-ink);
}

.ng-topbar-cmdk kbd {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 10.5px;
  padding: 1px 5px;
  border-radius: 4px;
  background: var(--ng-subtle);
  color: var(--ng-ink-secondary);
}

.ng-canvas {
  flex: 1;
  overflow-y: auto;
  background: var(--ng-bg);
}

/* Command Palette */
.ng-cmdk-input-wrap {
  display: flex;
  align-items: center;
  gap: 10px;
}

.ng-cmdk-input {
  flex: 1;
  border: none;
  outline: none;
  font-size: 14px;
  color: var(--ng-ink);
  background: transparent;
}

.ng-cmdk-esc {
  font-size: 10.5px;
  font-family: ui-monospace, monospace;
  color: var(--ng-ink-faint);
  border: 1px solid var(--ng-border);
  padding: 2px 6px;
  border-radius: 5px;
}

.ng-cmdk-list {
  max-height: 320px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.ng-cmdk-empty {
  padding: 24px;
  text-align: center;
  font-size: 13px;
  color: var(--ng-ink-muted);
}

.ng-cmdk-item {
  width: 100%;
  border: none;
  background: transparent;
  padding: 9px 12px;
  border-radius: 8px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  cursor: pointer;
  color: var(--ng-ink);
  font-size: 13px;
  transition: background 0.12s;
}

.ng-cmdk-item:hover {
  background: var(--ng-subtle);
}

.ng-cmdk-item-left {
  display: flex;
  align-items: center;
  gap: 9px;
}

.ng-cmdk-group {
  font-size: 11px;
  color: var(--ng-ink-faint);
}
</style>
