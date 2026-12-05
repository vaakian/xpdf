// Highlights the demo snippets at build time with the themes VitePress uses for
// code blocks, so they match the rest of the docs in light and dark mode.
import { codeToHtml } from 'shiki';
import { defineLoader } from 'vitepress';
import { examples, type Example } from './pdf-motion-examples';

export type HighlightedCode = Record<Example, string>;

declare const data: HighlightedCode;
export { data };

export default defineLoader({
  async load(): Promise<HighlightedCode> {
    const entries = await Promise.all(Object.entries(examples).map(async ([id, { code }]) => {
      const html = await codeToHtml(code, {
        lang: 'ts',
        themes: { light: 'github-light', dark: 'github-dark' },
        defaultColor: false,
      });
      // Keep only the tokens; the demo supplies its own <code> wrapper.
      const inner = html.match(/<code>([\s\S]*)<\/code>/)?.[1] ?? '';
      return [id, inner] as const;
    }));
    return Object.fromEntries(entries) as HighlightedCode;
  },
});
