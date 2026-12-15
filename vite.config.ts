import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// GitHub Pages serves this repo at https://<user>.github.io/ramlive/
export default defineConfig({
  base: '/ramlive/',
  plugins: [react()],
  build: { chunkSizeWarningLimit: 600 },
});
