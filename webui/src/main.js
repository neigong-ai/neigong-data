import * as Vue from 'vue';
import { createPinia } from 'pinia';
import ElementPlus from 'element-plus';
import 'element-plus/dist/index.css';
import * as ElementPlusIconsVue from '@element-plus/icons-vue';
import './styles/design-system.css';
import App from './App.vue';
import { router } from './router.js';

// Official NeiGong-Data Extension Runtime Contract (consumed by ESM extensions such as neigong-data-hr)
window.__NEIGONG_DATA_RUNTIME__ = {
  vue: Vue,
  elementPlus: ElementPlus,
  icons: ElementPlusIconsVue,
  Vue,
  ElementPlus,
  ElementPlusIconsVue,
};

const app = Vue.createApp(App);
app.use(createPinia());
app.use(ElementPlus);
for (const [name, comp] of Object.entries(ElementPlusIconsVue)) {
  app.component(name, comp);
}
app.use(router);
app.mount('#app');
