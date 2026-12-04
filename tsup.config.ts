import { copyFile, readFile, writeFile } from 'node:fs/promises';
import { defineConfig } from 'tsup';

export default defineConfig({
  entry: { index: 'src/index.ts', worker: 'src/worker/worker.ts' },
  format: ['esm', 'cjs'],
  dts: true,
  sourcemap: true,
  clean: true,
  target: 'es2022',
  external: ['@embedpdf/pdfium'],
  // Ship the wasm as `xpdfjs/pdfium.wasm`, together with the license texts its redistribution requires.
  async onSuccess() {
    const pkg = 'node_modules/@embedpdf/pdfium';
    await copyFile(`${pkg}/dist/pdfium.wasm`, 'dist/pdfium.wasm');
    const licenses = await Promise.all(['LICENSE', 'LICENSE.pdfium'].map((f) => readFile(`${pkg}/${f}`, 'utf8')));
    await writeFile('dist/pdfium.LICENSE.txt', licenses.join('\n\n'));
  },
  esbuildOptions(options, ctx) {
    // loader.ts uses __filename in CJS and import.meta.url in ESM; silence the CJS-only warning.
    if (ctx.format === 'cjs') options.logOverride = { 'empty-import-meta': 'silent' };
  },
});
