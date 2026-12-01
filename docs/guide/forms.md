# Forms

```ts
const fields = await doc.getFormFields();
// [{ name, type: 'text'|'checkbox'|'radio'|'combobox'|'listbox'|…, value, checked?, options?, readOnly, required, widgets: [{ pageIndex, rect }] }]

await doc.setFormField('email', 'ada@example.com');
await doc.fillForm({ name: 'Ada', subscribe: true, country: 'United Kingdom', plan: 'pro' /* radio export value */ });

await doc.flatten();   // make the filled values permanent
```

Form fields render through PDFium's form engine, so their appearance matches Chrome.

## Creating fields

```ts
await page.addFormField({ type: 'text', name: 'signature_name', rect: { x: 72, y: 700, width: 200, height: 22 } });
await page.addFormField({ type: 'checkbox', name: 'agree', rect: { x: 72, y: 730, width: 14, height: 14 }, value: true });
```
