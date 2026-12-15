import { defineStore } from 'pinia';
import { api, getToken, setToken, getSavedProjectId, setSavedProjectId } from '../api/client.js';

export const useAppStore = defineStore('app', {
  state: () => ({
    bootstrapped: false,
    token: getToken(),
    user: null,
    projects: [],
    activeProjectId: getSavedProjectId(),
    extensionApps: [],
    sessions: [],
    activeSessionId: '',
    roles: [],
  }),
  getters: {
    isAuthenticated: (s) => Boolean(s.token && s.user),
    isAdmin: (s) => Boolean(s.user?.is_admin || s.user?.isAdmin),
    activeProject: (s) => s.projects.find((p) => p.id === s.activeProjectId) || s.projects[0] || null,
    permissions() {
      if (this.isAdmin) {
        return ['ask_data', 'data_manage', 'business_config', 'report_manage', 'member_manage', 'model_service_manage', 'approve_config'];
      }
      return this.activeProject?.my_permissions || [];
    },
    visibleExtensionApps() {
      const perms = new Set(this.permissions);
      return (this.extensionApps || []).filter((app) => {
        if (!Array.isArray(app.permissions) || !app.permissions.length) return true;
        return this.isAdmin || app.permissions.some((p) => perms.has(p));
      });
    },
  },
  actions: {
    hasPermission(perm) {
      if (this.isAdmin) return true;
      return this.permissions.includes(perm);
    },
    async login(username, password) {
      const data = await api.post('/api/auth/login', { username, password });
      this.token = data.access_token;
      setToken(data.access_token);
      this.user = data.user;
      await this.loadWorkspace();
      this.bootstrapped = true;
      return data.user;
    },
    async bootstrap() {
      const token = getToken();
      this.token = token;
      if (!token) {
        this.bootstrapped = true;
        return false;
      }
      try {
        this.user = await api.get('/api/auth/me');
        await this.loadWorkspace();
        this.bootstrapped = true;
        return true;
      } catch {
        this.token = '';
        setToken('');
        this.user = null;
        this.bootstrapped = true;
        return false;
      }
    },
    async loadWorkspace() {
      const [projects, extData, roles] = await Promise.all([
        api.get('/api/projects'),
        api.get('/api/system/extensions').catch(() => ({ apps: [] })),
        api.get('/api/roles').catch(() => []),
      ]);
      this.projects = projects || [];
      this.extensionApps = extData?.apps || [];
      this.roles = roles || [];
      if (!this.projects.some((p) => p.id === this.activeProjectId)) {
        this.activeProjectId = this.projects[0]?.id || '';
      }
      setSavedProjectId(this.activeProjectId);
      if (this.activeProjectId) {
        await this.loadSessions();
      }
    },
    async switchProject(projectId) {
      this.activeProjectId = projectId;
      this.activeSessionId = '';
      setSavedProjectId(projectId);
      await this.loadSessions();
    },
    async loadSessions() {
      if (!this.activeProjectId) {
        this.sessions = [];
        return;
      }
      try {
        this.sessions = await api.get(`/api/projects/${this.activeProjectId}/sessions`);
      } catch {
        this.sessions = [];
      }
    },
    setActiveSession(id) {
      this.activeSessionId = id || '';
    },
    logout() {
      this.token = '';
      setToken('');
      this.user = null;
      this.projects = [];
      this.sessions = [];
      this.activeSessionId = '';
    },
  },
});
