export const examples = {
  search: {
    label: 'Search', tool: 'Find', result: '2 matches',
    caption: 'Find both matches for “PDFium” and step to the next one.',
    code: "await doc.search('PDFium')", guide: '/guide/text-and-search#search',
  },
  highlight: {
    label: 'Highlight', tool: 'Select text', result: 'Annotation added',
    caption: 'Select “sharp at any zoom” and save it as a highlight annotation.',
    code: "await page.highlight('sharp at any zoom')", guide: '/guide/annotations#shortcuts',
  },
  redact: {
    label: 'Redact', tool: 'Redaction tool', result: 'Redaction applied',
    caption: 'Remove “ACME Corp” from the saved PDF, not just cover it.',
    code: "await page.redact('ACME Corp')", guide: '/guide/editing#redaction',
  },
  edit: {
    label: 'Edit text', tool: 'Text editor', result: 'Text replaced',
    caption: 'Replace “Draft” with “Published” in the existing text and font.',
    code: "await page.replaceText('Draft', 'Published')", guide: '/guide/editing#rewriting-text',
  },
  forms: {
    label: 'Fill form', tool: 'Form fields', result: '2 fields filled',
    caption: 'Fill a name field and check an approval box.',
    code: "await doc.fillForm({ name: 'Ada Lovelace', approved: true })", guide: '/guide/forms',
  },
  sign: {
    label: 'Sign', tool: 'Ink & stamp', result: '2 annotations',
    caption: 'Sign with an ink annotation and add an Approved stamp.',
    code: "await page.addInk(strokes);\nawait page.addStamp(rect, 'Approved')", guide: '/guide/annotations#shortcuts',
  },
  reorder: {
    label: 'Reorder', tool: 'Page thumbnails', result: 'Order 3 · 1 · 2',
    caption: 'Drag the sign-off page to the front of the document.',
    code: 'await doc.reorderPages([2, 0, 1])', guide: '/guide/pages',
  },
  merge: {
    label: 'Merge', tool: 'Combine files', result: '3 pages',
    caption: 'Combine two documents into a new one.',
    code: 'await PDF.merge([a, b])', guide: '/guide/pages',
  },
};

export type Example = keyof typeof examples;
export const exampleOrder = Object.keys(examples) as Example[];
