import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import { resolve } from 'node:path';

export default defineConfig({
  plugins: [vue()],
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src'),
    },
  },
  server: {
    port: 5178,
    proxy: {
      '/api': 'http://127.0.0.1:8094',
      '/extensions': 'http://127.0.0.1:8094',
      '/portal': 'http://127.0.0.1:8094',
      '/mcp': 'http://127.0.0.1:8094',
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
  },
});
