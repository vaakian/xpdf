<div align="center">

# xpdf<sub>js</sub>

**PDFium（WebAssembly）を搭載した、モダンな TypeScript 製 PDF ツールキット。**
表示 · 選択 · 検索 · 注釈 · コメント · 入力と署名 · 墨消し · 書き換え · ページ整理 · 保存を、ブラウザーと Node.js で。

[ドキュメント](https://vaakian.github.io/xpdf/) · [ライブデモ](https://vaakian.github.io/xpdf/demo/) · [API 仕様](../docs/spec.md)

[English](../README.md) · [简体中文](./README.zh-CN.md) · 日本語 · [Français](./README.fr.md)

</div>

![デモ](../docs/assets/demo.png)

## xpdfjs の特長

- **Chrome の PDF エンジン。** PDFium は Chrome で PDF を描画しているエンジンです。再現性、フォント、フォームの扱いも Chrome と同じです。
- **小さく一貫した API。** 非同期で型が付き、プレーンなデータを扱います。座標や寸法はすべて左上原点、ポイント単位です。
- **必要なものが揃ったビューアー。** 組み込むだけで使える `PDFViewer` に、テキスト選択、検索、ハンドル付きの注釈ツール、コメントスレッド、ページ上でのフォーム入力、その場でのテキスト編集、取り消し、印刷が備わっています。
- **メインスレッドを塞がない。** `PDF.useWorker()` で PDFium を Web Worker に移せます。API は変わりません。
- **本物の編集。** 編集結果は正規の PDF オブジェクトとして書き込まれます。外観ストリーム付きの注釈、使用した文字だけに絞った埋め込みフォント、AES-256 暗号化に対応します。墨消しした内容は覆い隠されるのではなく、保存したファイルから削除されます。

## インストール

```bash
npm i xpdfjs
```

## 30 秒ツアー

```ts
import { PDF } from 'xpdfjs';

const doc = await PDF.open('/report.pdf');            // URL、File、Blob、ArrayBuffer、Uint8Array、パス（Node）

// レンダリング
const png = await doc.getPage(0).toPNG({ scale: 2 });
await doc.getPage(0).renderToCanvas(canvas, { scale: devicePixelRatio });

// テキスト、選択、検索
const text = await doc.getPage(0).getText();
const hits = await doc.search('revenue', { wholeWord: true });
const sel  = await doc.getPage(0).getSelection({ x: 72, y: 100 }, { x: 300, y: 140 });

// 注釈
const page = doc.getPage(0);
await page.highlight('important', { color: 'yellow' });
await page.addNote({ x: 500, y: 60 }, 'Check this number');
await page.addInk([[{ x: 10, y: 10 }, { x: 80, y: 40 }]], { color: 'blue' });
await page.addStamp({ x: 400, y: 700, width: 150, height: 50 }, 'Approved');

// 編集
await page.replaceText('2023', '2024');
await page.addText('Reviewed', { x: 72, y: 40, fontSize: 14, color: 'green' });
await page.redact('ACME Corp');                         // 内容を完全に削除
await doc.addWatermark('CONFIDENTIAL');
await doc.addHeaderFooter({ footer: { right: '{page} / {pages}' } });

// あらゆる文字体系をページ本文、テキストボックス、フォームで
await PDF.addFallbackFont('/fonts/NotoSansSC-Regular.ttf');
await page.addText('你好', { x: 72, y: 60, fontSize: 14 });

// フォーム
await doc.fillForm({ name: 'Ada Lovelace', subscribe: true });

// ページ
await doc.addPage({ size: 'A4' });
await doc.movePage(0, 3);
const merged = await PDF.merge([doc, '/appendix.pdf']);
const scans = await PDF.fromImages([jpgBytes, pngBytes], { size: 'A4' });

// 保存
const bytes = await doc.save({ encrypt: { userPassword: '', ownerPassword: 's3cret', permissions: { modify: false } } });
await doc.close();
```

## ビューアー

```ts
import { PDF, PDFViewer } from 'xpdfjs';

const viewer = new PDFViewer(document.querySelector('#viewer')!, { zoom: 'fit-width' });
await viewer.open('/report.pdf');

viewer.setTool('highlight', { color: '#ffd400' });   // ほかに select、pan、edit、ink、eraser、text、note、stamp、図形、redact …
await viewer.find('revenue');                        // 一致箇所をすべて強調、次へは viewer.findNext()
viewer.on('selectionchange', ({ text }) => console.log(text));

// ビューアー経由の変更は、独自のものも含めてすべて取り消せます
await viewer.edit('Rotate page', (doc) => doc.getPage(0).rotate(90));
await viewer.undo();
```

描画されるのは表示中のページだけです。テキストの選択範囲は PDFium 自身のグリフ枠から計算し、canvas に描画します。不可視のテキストレイヤーがないため、選択範囲が文字からずれることはなく、ネイティブのコンテキストメニューもそのまま使えます。

| | |
|---|---|
| 閲覧 | 単ページまたは見開き、幅またはページに合わせる、ピンチと Ctrl/⌘ + ホイールによるズーム、どの倍率でも鮮明な表示、ライト・ダーク・セピアの紙色、リンク、印刷 |
| 注釈 | テキストマークアップ、ペン、消しゴム、図形、直線と矢印、テキストボックス、返信できるノート、スタンプと画像。移動、サイズ変更、色変更、コピーと貼り付け、複製 |
| 編集 | 行をクリックして書き換え、画像の移動とサイズ変更、テキストや領域の墨消し |
| フォーム | キーボードまたはマウスでページ上のフィールドに直接入力 |
| UI の構築 | あらゆる操作のイベント、独自オーバーレイ用の `toClientRect()` と `clientToPage()`、CSS 変数、翻訳可能なラベル |

[ライブデモ](https://vaakian.github.io/xpdf/demo/)はこの API で作られており、コードパネルに各操作に対応する呼び出しが表示されます。ソースは [`demo/`](../demo) にあります。

## Web Worker を使う（アプリでは推奨）

```ts
// Vite
import PdfWorker from 'xpdfjs/worker?worker';
await PDF.useWorker(new PdfWorker());

// その他のバンドラー（標準的な module worker の書き方。検証済みは今のところ Vite のみ）
await PDF.useWorker(new Worker(new URL('xpdfjs/worker', import.meta.url), { type: 'module' }));
```

## `pdfium.wasm` はどこから読み込まれる？

- **Node.js：** `node_modules/@embedpdf/pdfium` から自動的に読み込まれます。
- **ブラウザー：** 既定では、同梱版と完全に一致するバージョンを jsDelivr から取得します。自分でホストする場合：

```ts
import wasmUrl from '@embedpdf/pdfium/pdfium.wasm?url'; // Vite
await PDF.init({ wasmUrl });                             // または PDF.useWorker(worker, { wasmUrl })
```

## 機能

| 分野 | 内容 |
|---|---|
| レンダリング | 任意の倍率や DPI、サイズに合わせた表示、タイル（`region`）、追加の回転、透明背景、グレースケール、印刷モード、PNG/Blob/canvas 出力 |
| テキスト | プレーンテキスト、文字・単語・行の位置情報、キャレット単位で正確なヒットテスト、canvas に描画するドラッグ・単語・行選択、矩形内のテキスト取得、行末ハイフンを除いたコピー |
| 検索 | 大文字と小文字の区別、単語単位の一致、行ごとのハイライト矩形、前後の文脈、文書全体のインクリメンタル検索 |
| ナビゲーション | アウトラインの読み書き、リンク（注釈およびテキストから検出した URL）、名前付き移動先、ページラベル |
| 注釈 | ハイライト、下線、取り消し線、波線、ノート、フリーテキスト、インク、長方形、楕円、直線・矢印、多角形、折れ線、スタンプ（定型または画像）、リンク、キャレット、墨消し。外観ストリーム付きの作成・読み取り・更新・削除、コメントスレッド、JSON の書き出しと読み込み、フラット化 |
| フォーム | テキスト、チェックボックス、ラジオ、コンボ、リストの各フィールドの読み取り・入力・作成、電子署名の読み取り、フラット化 |
| 編集 | 元のフォントのままテキストを置換、折り返しと配置に対応したテキスト・画像・ベクター図形の追加、オブジェクトの変更・移動・削除、画像の抽出、透かし、ヘッダーとフッター |
| フォント | TrueType と OpenType フォントの読み込み、標準フォントにない文字体系への自動フォールバック、使用したグリフだけを埋め込み |
| 墨消し | 内容（テキスト、画像、ベクター）の完全な削除、マークしてから適用するワークフロー |
| ページ | 追加、削除、移動、並べ替え、回転、複製、取り込み、抽出、分割、結合、N アップ、トリミング、画像から PDF への変換、ページボックス |
| 文書 | メタデータ、言語、権限、暗号化（AES-256）と復号、添付ファイル、タグ付きファイルの構造ツリー、スナップショット、増分保存 |
| 実行環境 | ブラウザー（メインスレッドまたは Worker）、Node.js ≥ 18、ESM と CJS、完全な TypeScript 型定義 |

## ドキュメント

以下のドキュメントは英語です。

- [はじめに](../docs/guide/getting-started.md)
- ガイド：[レンダリング](../docs/guide/rendering.md)、[テキストと検索](../docs/guide/text-and-search.md)、[注釈](../docs/guide/annotations.md)、[編集](../docs/guide/editing.md)、[フォント](../docs/guide/fonts.md)、[フォーム](../docs/guide/forms.md)、[ページと文書](../docs/guide/pages.md)、[ビューアー](../docs/guide/viewer.md)、[Worker とバンドラー](../docs/guide/worker.md)
- [API 仕様](../docs/spec.md)

## 開発

```bash
npm install
npm test          # vitest (Node)
npm run build     # tsup → dist/
npm run demo      # ビルドしてデモアプリを起動（Vite）
npm run docs:dev  # ドキュメントサイト（VitePress）
npm run e2e:viewer                     # Chromium でビューアーをテスト（npx playwright install chromium）
npm run e2e -- http://localhost:5173/  # 起動中のデモを Chromium でテスト
```

## ライセンス

xpdfjs は MIT ライセンスです。PDFium は Apache-2.0（Google、Foxit）、WebAssembly ビルドは [`@embedpdf/pdfium`](https://www.npmjs.com/package/@embedpdf/pdfium)（MIT）のものです。
