import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

export default defineConfig({
  build: { assetsInlineLimit: 0, outDir: 'dist' },
  // rehype-katex reads KaTeX's HTML with this package. Its browser build uses the page's own parser, where our Content-Security-Policy refuses every
  // style in a formula and logs an error for each; the other build only makes a tree, which React draws.
  resolve: { alias: { 'hast-util-from-html-isomorphic': fileURLToPath(new URL('../../node_modules/hast-util-from-html-isomorphic/index.js', import.meta.url)) } },
});
