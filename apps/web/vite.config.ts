import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwind from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));
const project = fileURLToPath(new URL('../../', import.meta.url));

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, project, '');
  return {
    root, envDir: project, plugins: [react(), tailwind()],
    worker: { format: 'es' },
    server: { host: '127.0.0.1', port: 5173, strictPort: true, fs: { allow: [project] },
      proxy: { '/api': { target: 'http://127.0.0.1:' + (env.PORT || '4328'), changeOrigin: false } } },
    build: { chunkSizeWarningLimit: 650 }
  };
});
