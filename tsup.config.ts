import { defineConfig } from 'tsup';

export default defineConfig({
  entry: { index: 'src/index.ts', worker: 'src/worker/worker.ts' },
  format: ['esm', 'cjs'],
  dts: true,
  sourcemap: true,
  clean: true,
  target: 'es2022',
  external: ['@embedpdf/pdfium'],
  esbuildOptions(options, ctx) {
    // loader.ts uses __filename in CJS and import.meta.url in ESM; silence the CJS-only warning.
    if (ctx.format === 'cjs') options.logOverride = { 'empty-import-meta': 'silent' };
  },
});
