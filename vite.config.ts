import { defineConfig, type Plugin } from 'vite';
import { en } from './src/i18n/en.ts';

// SITE_URL is the public URL of the site, e.g. https://smokedtoday.in or
// https://user.github.io/smoked-today. Its path becomes Vite's base.
const SITE_URL = (process.env.SITE_URL || 'http://localhost:5173').replace(/\/+$/, '');
const base = new URL(SITE_URL + '/').pathname;

// Cloudflare Web Analytics token (public; it ends up in the HTML). Unset = no beacon.
const CF_TOKEN = (process.env.CF_ANALYTICS_TOKEN || '').trim();
if (CF_TOKEN && !/^[A-Za-z0-9]+$/.test(CF_TOKEN)) throw new Error('CF_ANALYTICS_TOKEN must be alphanumeric');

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

/** Cloudflare Web Analytics beacon on every built page (cookieless). Only in builds with CF_ANALYTICS_TOKEN set. */
function cfBeacon(): Plugin {
  return {
    name: 'cf-beacon',
    apply: 'build',
    transformIndexHtml: () =>
      CF_TOKEN
        ? [
            {
              tag: 'script',
              attrs: { defer: true, src: 'https://static.cloudflareinsights.com/beacon.min.js', 'data-cf-beacon': JSON.stringify({ token: CF_TOKEN }) },
              injectTo: 'body',
            },
          ]
        : [],
  };
}

export default defineConfig({
  base,
  plugins: [i18nHtml(), baseLinks(), cfBeacon()],
  define: { __SITE_URL__: JSON.stringify(SITE_URL) },
  build: {
    target: 'es2020',
    rollupOptions: {
      input: { main: 'index.html', methodology: 'methodology/index.html' },
    },
  },
});
