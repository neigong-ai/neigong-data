const TOKEN_KEY = 'neigong_data_oss_token';
const PROJECT_KEY = 'neigong_data_oss_project';

export function getToken() {
  return localStorage.getItem(TOKEN_KEY) || '';
}

export function setToken(token) {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

export function getSavedProjectId() {
  return localStorage.getItem(PROJECT_KEY) || '';
}

export function setSavedProjectId(id) {
  if (id) localStorage.setItem(PROJECT_KEY, id);
  else localStorage.removeItem(PROJECT_KEY);
}

export async function apiRequest(url, options = {}) {
  const token = getToken();
  const headers = { ...(options.headers || {}) };
  if (token && !headers.Authorization && !headers.authorization) {
    headers.Authorization = `Bearer ${token}`;
  }
  const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData;
  if (!isFormData && options.body !== undefined && typeof options.body !== 'string') {
    headers['Content-Type'] = 'application/json';
    options = { ...options, body: JSON.stringify(options.body) };
  }
  const res = await fetch(url, { ...options, headers });
  const text = await res.text();
  let payload;
  try {
    payload = text ? JSON.parse(text) : { success: res.ok, data: null };
  } catch {
    payload = { success: false, message: text || `HTTP ${res.status}`, data: null };
  }
  if (!res.ok || payload.success === false) {
    if (res.status === 401 && !url.includes('/api/auth/login')) {
      setToken('');
    }
    const err = new Error(payload.message || `请求失败 (${res.status})`);
    err.status = res.status;
    err.payload = payload;
    throw err;
  }
  return payload.data;
}

export const api = {
  get: (url) => apiRequest(url, { method: 'GET' }),
  post: (url, body) => apiRequest(url, { method: 'POST', body }),
  put: (url, body) => apiRequest(url, { method: 'PUT', body }),
  patch: (url, body) => apiRequest(url, { method: 'PATCH', body }),
  delete: (url) => apiRequest(url, { method: 'DELETE' }),
  upload: (url, formData) => apiRequest(url, { method: 'POST', body: formData }),
};
