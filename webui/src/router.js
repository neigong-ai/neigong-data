import { createRouter, createWebHistory } from 'vue-router';
import { useAppStore } from './stores/app.js';

import LoginView from './views/LoginView.vue';
import AppShell from './components/AppShell.vue';
import AskStudioView from './views/AskStudioView.vue';
import DataSourcesView from './views/DataSourcesView.vue';
import KnowledgeBaseView from './views/KnowledgeBaseView.vue';
import McpPublishView from './views/McpPublishView.vue';
import ProjectSettingsView from './views/ProjectSettingsView.vue';
import AdminView from './views/AdminView.vue';
import ExtensionHostView from './views/ExtensionHostView.vue';

const routes = [
  { path: '/login', name: 'login', component: LoginView, meta: { public: true } },
  {
    path: '/',
    component: AppShell,
    children: [
      { path: '', redirect: '/ask' },
      { path: 'ask', name: 'ask', component: AskStudioView, meta: { title: '智能问答' } },
      { path: 'datasources', name: 'datasources', component: DataSourcesView, meta: { title: '数据源' } },
      { path: 'semantics', redirect: '/datasources' },
      { path: 'knowledge', name: 'knowledge', component: KnowledgeBaseView, meta: { title: '文档知识库' } },
      { path: 'mcp', name: 'mcp', component: McpPublishView, meta: { title: 'MCP 服务发布' } },
      { path: 'openapi', redirect: '/mcp' },
      { path: 'settings', name: 'settings', component: ProjectSettingsView, meta: { title: '项目设置' } },
      { path: 'admin', name: 'admin', component: AdminView, meta: { title: '系统管理', adminOnly: true } },
      { path: 'ext/:extId', name: 'extension', component: ExtensionHostView, meta: { title: '扩展应用' } },
    ],
  },
  { path: '/:pathMatch(.*)*', redirect: '/ask' },
];

export const router = createRouter({
  history: createWebHistory(),
  routes,
});

router.beforeEach(async (to) => {
  const store = useAppStore();
  if (!store.bootstrapped) {
    await store.bootstrap();
  }
  if (!to.meta?.public && !store.isAuthenticated) {
    return { name: 'login', query: { redirect: to.fullPath } };
  }
  if (to.name === 'login' && store.isAuthenticated) {
    return { name: 'ask' };
  }
  if (to.meta?.adminOnly && !store.isAdmin) {
    return { name: 'ask' };
  }
  return true;
});
