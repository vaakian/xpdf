<script setup>
import PdfMotionDemo from '../.vitepress/theme/PdfMotionDemo.vue';
</script>

# Forms

<PdfMotionDemo mode="forms" />

```ts
const fields = await doc.getFormFields();
// [{ name, type: 'text'|'checkbox'|'radio'|'combobox'|'listbox'|…, value, checked?, options?, readOnly, required, widgets: [{ pageIndex, rect }] }]

await doc.setFormField('email', 'ada@example.com');
await doc.fillForm({ name: 'Ada', subscribe: true, country: 'United Kingdom', plan: 'pro' /* radio export value */ });

const values = await doc.getFormValues();   // { name: 'Ada', subscribe: true, … } — the inverse of fillForm

await doc.flatten();   // make the filled values permanent
```

Form fields render through PDFium's form engine, so their appearance matches Chrome.

In the [viewer](./viewer.md#forms), readers fill in forms right on the page.

## Creating fields

```ts
await page.addFormField({ type: 'text', name: 'full_name', rect: { x: 72, y: 700, width: 200, height: 22 }, required: true });
await page.addFormField({ type: 'text', name: 'notes', rect, multiline: true, maxLength: 500 });
await page.addFormField({ type: 'checkbox', name: 'agree', rect: { x: 72, y: 730, width: 14, height: 14 }, value: true });
await page.addFormField({ type: 'combobox', name: 'plan', rect, options: ['Free', 'Pro'], value: 'Pro' });
await page.addFormField({ type: 'listbox', name: 'size', rect, options: ['S', 'M', 'L'] });
await page.addFormField({
  type: 'radio',
  name: 'delivery',
  buttons: [
    { value: 'post', rect: { x: 72, y: 760, width: 14, height: 14 } },
    { value: 'email', rect: { x: 140, y: 760, width: 14, height: 14 } },
  ],
  borderColor: '#888',
});
```

All fields take `borderColor`, `backgroundColor`, `borderWidth`, `readOnly` and `required`; text and choice fields also
`fontSize` and `fontColor`.

## Digital signatures

```ts
for (const s of await doc.getSignatures()) console.log(s.reason, s.time, s.coversDocument);
```

`coversDocument` is `false` when the file was changed after signing. `contents` and `byteRange` hold what a
cryptography library needs to verify the signature; xpdfjs does not check certificates itself.
