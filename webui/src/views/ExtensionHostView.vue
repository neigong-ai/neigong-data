<template>
  <div class="ng-ext-host">
    <div v-if="errorMsg" class="ng-page">
      <div class="ng-panel">
        <h3 style="margin-top: 0">扩展应用加载失败</h3>
        <p style="color: var(--ng-danger)">{{ errorMsg }}</p>
      </div>
    </div>
    <component v-else-if="loadedComponent" :is="loadedComponent" :context="extensionContext" />
    <div ref="mountEl" class="ng-ext-mount"></div>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useAppStore } from '../stores/app.js';
import { getToken } from '../api/client.js';

const route = useRoute();
const router = useRouter();
const store = useAppStore();
const mountEl = ref(null);
const loadedComponent = shallowRef(null);
const errorMsg = ref('');
let unmountFn = null;

async function extensionRequest(cfg = {}) {
  let url = cfg.url || '';
  if (cfg.params && typeof cfg.params === 'object') {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(cfg.params)) {
      if (v !== undefined && v !== null) qs.set(k, String(v));
    }
    const str = qs.toString();
    if (str) url += (url.includes('?') ? '&' : '?') + str;
  }
  const token = getToken();
  const headers = { ...(cfg.headers || {}) };
  if (token && !headers.Authorization && !headers.authorization) {
    headers.Authorization = `Bearer ${token}`;
  }
  const method = String(cfg.method || 'GET').toUpperCase();
  const isFormData = typeof FormData !== 'undefined' && cfg.data instanceof FormData;
  let body;
  if (cfg.data !== undefined && method !== 'GET' && method !== 'HEAD') {
    if (isFormData || typeof cfg.data === 'string') {
      body = cfg.data;
    } else {
      headers['Content-Type'] = headers['Content-Type'] || 'application/json';
      body = JSON.stringify(cfg.data);
    }
  }
  const res = await fetch(url, { method, headers, body });
  if (cfg.responseType === 'blob') {
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.blob();
  }
  const text = await res.text();
  let json;
  try {
    json = text ? JSON.parse(text) : { success: res.ok, data: null };
  } catch {
    json = { success: res.ok, message: text, data: null };
  }
  if (!res.ok || json.success === false) {
    const err = new Error(json.message || `请求失败 (${res.status})`);
    err.response = { status: res.status, data: json };
    throw err;
  }
  return json;
}

const extensionContext = computed(() => ({
  projectId: store.activeProjectId,
  projectName: store.activeProject?.name || '当前项目',
  token: getToken(),
  user: store.user,
  isAdmin: store.isAdmin,
  permissions: store.permissions,
  hasPermission: (perm) => store.hasPermission(perm),
  subpath: typeof route.query.tab === 'string' ? route.query.tab : '',
  apiBase: '',
  request: extensionRequest,
  navigate: (path) => router.push(path),
}));

function ensureStylesheet(url, id) {
  if (!url) return;
  const linkId = `ng-ext-style-${id}`;
  if (document.getElementById(linkId)) return;
  const link = document.createElement('link');
  link.id = linkId;
  link.rel = 'stylesheet';
  link.href = url;
  document.head.appendChild(link);
}

async function mountExtension() {
  if (unmountFn) {
    try { unmountFn(); } catch {}
    unmountFn = null;
  }
  loadedComponent.value = null;
  errorMsg.value = '';

  const extId = route.params.extId;
  const appMeta = store.extensionApps.find((a) => a.id === extId);
  if (!appMeta) {
    errorMsg.value = `未找到扩展应用：${extId}`;
    return;
  }
  try {
    ensureStylesheet(appMeta.styleUrl, extId);
    const mod = await import(/* @vite-ignore */ `${appMeta.entryUrl}?v=${encodeURIComponent(appMeta.extensionVersion || '1')}`);
    const mount = mod.mount || mod.default?.mount;
    if (typeof mount === 'function') {
      const handle = await mount(mountEl.value, extensionContext.value);
      if (typeof handle === 'function') unmountFn = handle;
      else if (handle && typeof handle.unmount === 'function') unmountFn = () => handle.unmount();
    } else if (mod.default && (typeof mod.default === 'object' || typeof mod.default === 'function')) {
      loadedComponent.value = mod.default;
    } else {
      throw new Error(`扩展模块 ${appMeta.entryUrl} 未导出 Vue 组件或 mount() 方法`);
    }
  } catch (err) {
    errorMsg.value = err?.message || String(err);
  }
}

onMounted(mountExtension);
watch(() => route.params.extId, mountExtension);
onBeforeUnmount(() => {
  if (unmountFn) {
    try { unmountFn(); } catch {}
    unmountFn = null;
  }
});
</script>

<style scoped>
.ng-ext-host, .ng-ext-mount {
  width: 100%;
  min-height: 100%;
}
</style>
