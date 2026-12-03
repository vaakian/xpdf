# Fonts & languages

PDFium brings stand-ins for Latin text only. Two situations need a font from you:

1. **A PDF uses a font that is not embedded.** Common with Chinese, Japanese and Korean documents; without the font
   the text stays blank.
2. **You write text beyond Latin-1**, in page content, text boxes or form fields.

Both are solved by one call, before opening documents:

```ts
await PDF.addFallbackFont('/fonts/NotoSansSC-Regular.ttf');

const doc = await PDF.open('/contract.pdf');                       // 1. unembedded fonts now show
await page.addText('你好，世界', { x: 72, y: 72 });                  // 2. no `font` needed
await page.addFreeText(rect, '请在此处签名');
await doc.setFormField('name', '王小明');
await doc.replaceText('甲方', '乙方');
```

Only the glyphs that are actually used are embedded, so a few words add kilobytes to the file, not the whole font.

## Several fonts

```ts
await PDF.addFallbackFont('/fonts/NotoSansSC.ttf', { scripts: ['chinese-simplified'] });
await PDF.addFallbackFont('/fonts/NotoSerifSC.ttf', { scripts: ['chinese-simplified'], serif: true });
await PDF.addFallbackFont('/fonts/NotoSansJP.ttf', { scripts: ['japanese'] });
await PDF.addFallbackFont('/fonts/Carlito-Regular.ttf', { names: ['Calibri'] });
await PDF.addFallbackFont('/fonts/Carlito-Bold.ttf', { names: ['Calibri'], weight: 700 });
```

| Option | |
|---|---|
| `scripts` | `latin cyrillic greek chinese-simplified chinese-traditional japanese korean arabic hebrew thai`. Without `scripts` and `names`, the font serves everything but Latin |
| `names` | font names it stands in for |
| `weight`, `italic`, `serif` | used to choose between several candidates |
| `index` | which font of a `.ttc` collection |

In Node.js the source can be a path, for example a system font.

## A font for one document

```ts
const font = await doc.loadFont(ttfBytes);
await page.addText('Brand headline', { x: 72, y: 72, fontSize: 32, font });
const { width } = await doc.measureText('Brand headline', { font, fontSize: 32 });
```

::: tip Use TrueType files
Fonts with TrueType outlines (most `.ttf` files) are cut down to the used glyphs. Fonts with PostScript outlines
(most `.otf` files) show unembedded text just as well, but writing with them embeds the complete font, and text boxes
cannot use them.
:::
