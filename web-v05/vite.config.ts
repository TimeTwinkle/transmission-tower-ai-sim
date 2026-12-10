import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/* /api 代理到本地 Node 内核（8899 = npm start 默认端口），前端零跨域配置 */
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5175,
    strictPort: true,
    /* .tmp 下是验收产物（截图/下载），不能被 watcher 监视：Windows 上 .crdownload 会触发 EBUSY 崩掉 */
    watch: { ignored: ['**/.tmp/**', '**/dist/**', '**/node_modules/**'] },
    proxy: {
      '/api': { target: 'http://127.0.0.1:8899', changeOrigin: true },
    },
  },
  preview: {
    port: 4173,
    host: '127.0.0.1',
    proxy: {
      '/api': { target: 'http://127.0.0.1:8899', changeOrigin: true },
    },
  },
});