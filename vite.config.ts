import { defineConfig, type Plugin } from 'vite';
import { en } from './src/i18n/en.ts';

// SITE_URL is the public URL of the site, e.g. https://smokedtoday.in or
// https://user.github.io/smoked-today. Its path becomes Vite's base.
const SITE_URL = (process.env.SITE_URL || 'http://localhost:5173').replace(/\/+$/, '');
const base = new URL(SITE_URL + '/').pathname;

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Fill {{t:key}} tokens in HTML from src/i18n/en.ts (strings containing markup are inserted raw). */
function i18nHtml(): Plugin {
  return {
    name: 'i18n-html',
    transformIndexHtml: {
      order: 'pre',
      handler: (html) =>
        html.replaceAll('{{year}}', String(new Date().getUTCFullYear())).replace(/\{\{t:(\w+)\}\}/g, (_, k: keyof typeof en) => {
          const v = en[k];
          if (v == null) throw new Error(`Missing string: ${k}`);
          const s = Array.isArray(v) ? v[1] : (v as string);
          return /<a /.test(s) ? s : esc(s);
        }),
    },
  };
}

/** Root-relative links in HTML (href="/methodology/") need the base path on GitHub project pages. */
function baseLinks(): Plugin {
  return {
    name: 'base-links',
    transformIndexHtml: {
      order: 'post',
      handler: (html) => (base === '/' ? html : html.replace(/(href|src)="\/(?!\/)/g, (m, a, off) => {
        return html.startsWith(base, off + a.length + 2) ? m : `${a}="${base}`;
      })),
    },
  };
}

export default defineConfig({
  base,
  plugins: [i18nHtml(), baseLinks()],
  define: { __SITE_URL__: JSON.stringify(SITE_URL) },
  build: {
    target: 'es2020',
    rollupOptions: {
      input: { main: 'index.html', methodology: 'methodology/index.html' },
    },
  },
});
