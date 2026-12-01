#!/usr/bin/env bash
# Pack the library and verify it from a clean consumer project: ESM, CJS, subpath exports, types.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
WORK="$(mktemp -d)"
cd "$ROOT"
npm run build >/dev/null
TGZ="$(npm pack --silent --pack-destination "$WORK" | tail -1)"
cd "$WORK"
npm init -y >/dev/null
npm i "./$TGZ" typescript@5 @types/node@22 >/dev/null 2>&1
cat > a.mjs <<'EOF'
import { PDF, PDFViewer, PageSizes } from 'xpdfjs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const doc = await PDF.create();
const p = await doc.addPage({ size: 'A4' });
await p.addText('consumer ok', { x: 50, y: 50 });
const re = await PDF.open(await doc.save());
console.log('esm:', (await re.getPage(0).getText()).trim(), typeof PDFViewer, PageSizes.A4.width);
console.log('worker:', import.meta.resolve('xpdfjs/worker').split('node_modules/')[1]);
console.log('wasm:', require.resolve('@embedpdf/pdfium/pdfium.wasm').split('node_modules/')[1]);
EOF
node a.mjs
node -e "const {PDF}=require('xpdfjs'); PDF.create().then(d=>d.addPage()).then(p=>console.log('cjs:', p.width))"
cat > b.ts <<'EOF'
import { PDF, PDFError, type Annotation, type RenderedImage } from 'xpdfjs';
export async function main(): Promise<void> {
  const doc = await PDF.open(new Uint8Array());
  const img: RenderedImage = await doc.getPage(0).render({ scale: 2 });
  const anns: Annotation[] = await doc.getPage(0).getAnnotations();
  const code: PDFError['code'] = 'PASSWORD';
  console.log(img.width, anns.length, code);
}
EOF
echo '{ "compilerOptions": { "target": "ES2022", "module": "NodeNext", "moduleResolution": "NodeNext", "strict": true, "noEmit": true, "lib": ["ES2022", "DOM"] }, "files": ["b.ts"] }' > tsconfig.json
npx tsc -p . && echo "tsc: ok"
echo "files: $(tar tzf "$TGZ" | sed 's#package/##' | tr '\n' ' ')"
rm -rf "$WORK"
