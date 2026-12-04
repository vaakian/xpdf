<div align="center">

# xpdf<sub>js</sub>

**现代化的 TypeScript PDF 工具包，由 PDFium（WebAssembly）驱动。**
渲染 · 选择 · 搜索 · 标注 · 评论 · 填写与签名 · 密文 · 改写 · 整理 · 保存，浏览器和 Node.js 均可使用。

[文档](https://vaakian.github.io/xpdf/) · [在线演示](https://vaakian.github.io/xpdf/demo/) · [API 规范](../docs/spec.md)

[English](../README.md) · 简体中文 · [日本語](./README.ja.md) · [Français](./README.fr.md)

</div>

![演示](../docs/assets/demo.png)

## 为什么选择 xpdfjs

- **Chrome 的 PDF 引擎。** Chrome 就是用 PDFium 渲染 PDF 的，因此还原度、字体和表单表现都与 Chrome 一致。
- **一套小巧统一的 API。** 全异步、有完整类型、使用普通数据对象；所有几何值都以左上角为原点，单位为 pt。
- **开箱即用。** `PDFViewer` 可直接嵌入，自带文本选择、搜索、带控制点的标注工具、评论串、页内表单填写、原位文本编辑、撤销和打印。
- **不占用主线程。** `PDF.useWorker()` 把 PDFium 移入 Web Worker，API 无需任何改动。
- **真正的编辑。** 编辑结果是真实的 PDF 对象：带外观流的标注、只保留所用字符的嵌入字体，以及 AES-256 加密。密文处理的内容会从保存的文件中彻底删除，而不只是被遮住。

## 安装

```bash
npm i xpdfjs
```

## 30 秒上手

```ts
import { PDF } from 'xpdfjs';

const doc = await PDF.open('/report.pdf');            // URL、File、Blob、ArrayBuffer、Uint8Array、路径（Node）

// 渲染
const png = await doc.getPage(0).toPNG({ scale: 2 });
await doc.getPage(0).renderToCanvas(canvas, { scale: devicePixelRatio });

// 文本、选择与搜索
const text = await doc.getPage(0).getText();
const hits = await doc.search('revenue', { wholeWord: true });
const sel  = await doc.getPage(0).getSelection({ x: 72, y: 100 }, { x: 300, y: 140 });

// 标注
const page = doc.getPage(0);
await page.highlight('important', { color: 'yellow' });
await page.addNote({ x: 500, y: 60 }, 'Check this number');
await page.addInk([[{ x: 10, y: 10 }, { x: 80, y: 40 }]], { color: 'blue' });
await page.addStamp({ x: 400, y: 700, width: 150, height: 50 }, 'Approved');

// 编辑
await page.replaceText('2023', '2024');
await page.addText('Reviewed', { x: 72, y: 40, fontSize: 14, color: 'green' });
await page.redact('ACME Corp');                         // 永久删除内容
await doc.addWatermark('CONFIDENTIAL');
await doc.addHeaderFooter({ footer: { right: '{page} / {pages}' } });

// 任意文字，可用于页面文本、文本框和表单字段
await PDF.addFallbackFont('/fonts/NotoSansSC-Regular.ttf');
await page.addText('你好', { x: 72, y: 60, fontSize: 14 });

// 表单
await doc.fillForm({ name: 'Ada Lovelace', subscribe: true });

// 页面
await doc.addPage({ size: 'A4' });
await doc.movePage(0, 3);
const merged = await PDF.merge([doc, '/appendix.pdf']);
const scans = await PDF.fromImages([jpgBytes, pngBytes], { size: 'A4' });

// 保存
const bytes = await doc.save({ encrypt: { userPassword: '', ownerPassword: 's3cret', permissions: { modify: false } } });
await doc.close();
```

## 查看器

```ts
import { PDF, PDFViewer } from 'xpdfjs';

const viewer = new PDFViewer(document.querySelector('#viewer')!, { zoom: 'fit-width' });
await viewer.open('/report.pdf');

viewer.setTool('highlight', { color: '#ffd400' });   // 还有：select、pan、edit、ink、eraser、text、note、stamp、形状、redact …
await viewer.find('revenue');                        // 高亮所有匹配项，viewer.findNext() 跳到下一个
viewer.on('selectionchange', ({ text }) => console.log(text));

// 通过查看器做的每次修改都可以撤销，包括你自己的代码所做的修改
await viewer.edit('Rotate page', (doc) => doc.getPage(0).rotate(90));
await viewer.undo();
```

只渲染可见的页面。文本选区根据 PDFium 自身的字形框计算，并绘制在 canvas 上。由于没有隐藏的文本层，选区始终与字形对齐，原生右键菜单也照常可用。

| | |
|---|---|
| 阅读 | 单页或双页并排，适应宽度或整页，双指缩放和 Ctrl/⌘ + 滚轮缩放，任意缩放比例下都清晰，浅色、深色和护眼纸色，链接，打印 |
| 标注 | 文本标记、画笔、橡皮擦、形状、直线和箭头、文本框、可回复的批注、图章和图片。支持移动、缩放、改色、复制粘贴和创建副本 |
| 编辑 | 点击一行即可改写，移动和缩放图片，对文本或区域做密文处理 |
| 表单 | 用键盘或鼠标直接在页面上填写 |
| 构建界面 | 所有操作都有事件，用 `toClientRect()` 和 `clientToPage()` 实现自己的叠加层，CSS 变量，可翻译的标签 |

[在线演示](https://vaakian.github.io/xpdf/demo/)就是用这套 API 构建的，其中的代码面板会显示每一步操作对应的调用。源码位于 [`demo/`](../demo)。

## 使用 Web Worker（推荐用于应用）

```ts
// Vite
import PdfWorker from 'xpdfjs/worker?worker';
await PDF.useWorker(new PdfWorker());

// 其他打包工具（标准的 module worker 写法；目前只在 Vite 上验证过）
await PDF.useWorker(new Worker(new URL('xpdfjs/worker', import.meta.url), { type: 'module' }));
```

## `pdfium.wasm` 从哪里来？

- **Node.js：** 自动从 `node_modules/@embedpdf/pdfium` 读取。
- **浏览器：** 默认从 jsDelivr 获取，并锁定为与本包对应的确切版本。如需自行托管：

```ts
import wasmUrl from '@embedpdf/pdfium/pdfium.wasm?url'; // Vite
await PDF.init({ wasmUrl });                             // 或 PDF.useWorker(worker, { wasmUrl })
```

## 功能

| 领域 | 内容 |
|---|---|
| 渲染 | 任意缩放比例或 DPI、适应尺寸、分块（`region`）、额外旋转、透明背景、灰度、打印模式，输出 PNG/Blob/canvas |
| 文本 | 纯文本；字符/单词/行的几何信息；精确到光标位置的命中测试；在 canvas 上绘制的拖选/单词/整行选区；提取矩形内文本；复制时去除断词连字符 |
| 搜索 | 区分大小写和全字匹配选项、逐行高亮矩形、上下文片段、增量式全文搜索 |
| 导航 | 读写大纲、链接（链接标注及文本中识别出的 URL）、命名目标、页码标签 |
| 标注 | 高亮、下划线、删除线、波浪线、批注、自由文本、墨迹、矩形、椭圆、直线/箭头、多边形、折线、图章（预设名称或图片）、链接、插入符、密文。完整的增删改查并带外观流；评论串；JSON 导出和导入；扁平化 |
| 表单 | 读取、填写和创建文本、复选框、单选、组合框和列表字段；读取数字签名；扁平化 |
| 编辑 | 以原字体原位替换文本；添加可换行和对齐的文本、图片及矢量形状；修改、移动或删除对象；提取图片；水印、页眉和页脚 |
| 字体 | 加载 TrueType 和 OpenType 字体；标准字体不支持的文字自动使用后备字体；只嵌入用到的字形 |
| 密文 | 真正删除内容（文本、图片、矢量），先标记后应用的流程 |
| 页面 | 添加、删除、移动、重排、旋转、复制、导入、提取、拆分、合并、多页合一、裁剪；图片转 PDF；页面框 |
| 文档 | 元数据、语言、权限、加密（AES-256）与解密、附件、带标签文件的结构树、快照、增量保存 |
| 运行环境 | 浏览器（主线程或 worker）、Node.js ≥ 18、ESM 和 CJS、完整的 TypeScript 类型 |

## 文档

以下文档为英文。

- [快速开始](../docs/guide/getting-started.md)
- 指南：[渲染](../docs/guide/rendering.md)、[文本与搜索](../docs/guide/text-and-search.md)、[标注](../docs/guide/annotations.md)、[编辑](../docs/guide/editing.md)、[字体](../docs/guide/fonts.md)、[表单](../docs/guide/forms.md)、[页面与文档](../docs/guide/pages.md)、[查看器](../docs/guide/viewer.md)、[Worker 与打包工具](../docs/guide/worker.md)
- [API 规范](../docs/spec.md)

## 开发

```bash
npm install
npm test          # vitest (Node)
npm run build     # tsup → dist/
npm run demo      # 构建并启动演示应用（Vite）
npm run docs:dev  # 文档站（VitePress）
npm run e2e:viewer                     # 在 Chromium 中测试查看器（npx playwright install chromium）
npm run e2e -- http://localhost:5173/  # 在 Chromium 中测试演示应用（需先启动）
```

## 许可证

xpdfjs 采用 MIT 许可证。PDFium 采用 Apache-2.0（Google、Foxit）；WebAssembly 构建来自 [`@embedpdf/pdfium`](https://www.npmjs.com/package/@embedpdf/pdfium)（MIT）。
