import { defineConfig } from 'vitepress';

export default defineConfig({
  title: 'xpdfjs',
  description: 'Consumer-grade TypeScript PDF toolkit powered by PDFium WebAssembly',
  base: '/xpdf/',
  cleanUrls: true,
  themeConfig: {
    nav: [
      { text: 'Guide', link: '/guide/getting-started' },
      { text: 'API spec', link: '/spec' },
      { text: 'Live demo', link: 'https://vaakian.github.io/xpdf/demo/' },
    ],
    sidebar: [
      {
        text: 'Guide',
        items: [
          { text: 'Getting started', link: '/guide/getting-started' },
          { text: 'Rendering', link: '/guide/rendering' },
          { text: 'Text, selection & search', link: '/guide/text-and-search' },
          { text: 'Annotations', link: '/guide/annotations' },
          { text: 'Editing content', link: '/guide/editing' },
          { text: 'Fonts & languages', link: '/guide/fonts' },
          { text: 'Forms', link: '/guide/forms' },
          { text: 'Pages & documents', link: '/guide/pages' },
          { text: 'Viewer', link: '/guide/viewer' },
          { text: 'Web Worker & bundlers', link: '/guide/worker' },
        ],
      },
      { text: 'Reference', items: [{ text: 'API specification', link: '/spec' }] },
    ],
    socialLinks: [{ icon: 'github', link: 'https://github.com/vaakian/xpdf' }],
    search: { provider: 'local' },
    outline: [2, 3],
  },
});
