import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  worker: { format: 'es' },
  optimizeDeps: { exclude: ['xpdfjs', '@embedpdf/pdfium'] },
  build: { target: 'es2022' },
});
