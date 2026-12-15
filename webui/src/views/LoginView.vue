<template>
  <div class="ng-login">
    <div class="ng-login-card">
      <div class="ng-login-head">
        <div class="ng-login-mark">N</div>
        <div>
          <h1>NeiGong-Data</h1>
          <p>开源企业级智能问数与 PageIndex 推理工作台</p>
        </div>
      </div>

      <el-form :model="form" label-position="top" @submit.prevent="handleLogin">
        <el-form-item label="用户名">
          <el-input v-model="form.username" size="large" placeholder="admin" autocomplete="username" />
        </el-form-item>
        <el-form-item label="密码">
          <el-input
            v-model="form.password"
            type="password"
            size="large"
            show-password
            placeholder="请输入密码"
            autocomplete="current-password"
            @keyup.enter="handleLogin"
          />
        </el-form-item>
        <el-button type="primary" size="large" class="ng-login-submit" :loading="loading" @click="handleLogin">
          登录工作台
        </el-button>
      </el-form>

      <div class="ng-login-foot">
        <div class="ng-demo-row">
          <span>演示账号</span>
          <code>admin / Admin@NeiGong2026!</code>
        </div>
        <div class="ng-oss-line">Apache-2.0 Open Source · DeepSeek DSH Kernel</div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { useAppStore } from '../stores/app.js';

const route = useRoute();
const router = useRouter();
const store = useAppStore();

const form = reactive({ username: '', password: '' });
const loading = ref(false);

async function handleLogin() {
  if (!form.username.trim() || !form.password) {
    return ElMessage.warning('请输入用户名和密码');
  }
  loading.value = true;
  try {
    await store.login(form.username.trim(), form.password);
    ElMessage.success('登录成功');
    const redirect = typeof route.query.redirect === 'string' && route.query.redirect.startsWith('/')
      ? route.query.redirect
      : '/ask';
    router.replace(redirect);
  } catch (err) {
    ElMessage.error(err.message || '登录失败');
  } finally {
    loading.value = false;
  }
}
</script>

<style scoped>
.ng-login {
  min-height: 100vh;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background-color: #fafafa;
  background-image: radial-gradient(#d4d4d8 1px, transparent 1px);
  background-size: 22px 22px;
}

.ng-login-card {
  width: 100%;
  max-width: 404px;
  background: #ffffff;
  border: 1px solid var(--ng-border);
  border-radius: 16px;
  padding: 36px 32px 28px;
  box-shadow: 0 18px 50px -12px rgba(9, 9, 11, 0.08);
}

.ng-login-head {
  display: flex;
  align-items: center;
  gap: 13px;
  margin-bottom: 28px;
}

.ng-login-mark {
  width: 38px;
  height: 38px;
  border-radius: 10px;
  background: #09090b;
  color: #ffffff;
  font-size: 18px;
  font-weight: 700;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.ng-login-head h1 {
  margin: 0;
  font-size: 19px;
  font-weight: 700;
  letter-spacing: -0.02em;
  color: var(--ng-ink);
}

.ng-login-head p {
  margin: 3px 0 0;
  font-size: 12.5px;
  color: var(--ng-ink-muted);
}

.ng-login-submit {
  width: 100%;
  height: 42px;
  margin-top: 6px;
  font-size: 14px;
}

.ng-login-foot {
  margin-top: 22px;
  padding-top: 16px;
  border-top: 1px solid var(--ng-border-subtle);
}

.ng-demo-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12px;
  color: var(--ng-ink-muted);
}

.ng-demo-row code {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11.5px;
  color: var(--ng-ink);
  background: var(--ng-subtle);
  padding: 2px 7px;
  border-radius: 5px;
}

.ng-oss-line {
  margin-top: 12px;
  text-align: center;
  font-size: 11px;
  color: var(--ng-ink-faint);
}
</style>
