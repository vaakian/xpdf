export const examples = {
  search: {
    label: 'Search', tool: 'Find “PDFium”', result: '2 matches',
    caption: 'Find both matches for “PDFium” on the page.',
    code: "await doc.search('PDFium')", guide: '/guide/text-and-search#search',
  },
  highlight: {
    label: 'Highlight', tool: 'Highlight tool', result: 'Annotation added',
    caption: 'Save “sharp at any zoom” as a highlight annotation.',
    code: "await page.highlight('sharp at any zoom')", guide: '/guide/annotations#shortcuts',
  },
  redact: {
    label: 'Redact', tool: 'Redaction tool', result: 'Redaction applied',
    caption: 'Remove “ACME Corp” from the saved PDF.',
    code: "await page.redact('ACME Corp')", guide: '/guide/editing#redaction',
  },
  edit: {
    label: 'Edit text', tool: 'Text editor', result: 'Text replaced',
    caption: 'Replace “Draft” with “Published” in the existing text.',
    code: "await page.replaceText('Draft', 'Published')", guide: '/guide/editing#rewriting-text',
  },
  forms: {
    label: 'Fill form', tool: 'Form fields', result: '2 fields filled',
    caption: 'Fill a name field and check an approval box.',
    code: "await doc.fillForm({ name: 'Ada Lovelace', approved: true })", guide: '/guide/forms',
  },
  reorder: {
    label: 'Reorder', tool: 'Page thumbnails', result: 'Order 3 · 1 · 2',
    caption: 'Move the sign-off page to the front of the document.',
    code: 'await doc.reorderPages([2, 0, 1])', guide: '/guide/pages',
  },
};

export type Example = keyof typeof examples;
export const exampleOrder = Object.keys(examples) as Example[];
