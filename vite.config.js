import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  root: 'web',
  appType: 'mpa',
  plugins: [react()],
  build: { outDir: 'dist', emptyOutDir: true, chunkSizeWarningLimit: 5000, rolldownOptions: { input: { home: 'web/index.html', app: 'web/app/index.html' } } },
});
