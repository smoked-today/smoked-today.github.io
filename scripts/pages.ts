// Post-build: one static page per city (dist/<id>.html → served at /<id>), with the
// real number pre-rendered and per-city Open Graph tags; plus sitemap.xml and 404.html.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { en } from '../src/i18n/en.ts';

const DIST = new URL('../dist/', import.meta.url);
const SITE_URL = (process.env.SITE_URL || 'http://localhost:4173').replace(/\/+$/, '');

type Row = [string, string, string, string, number, number, number | null, number | null, number];
const summary: { rows: Row[]; countries: Record<string, string>; lastDate: string } = JSON.parse(
  readFileSync(new URL('data/summary.json', DIST), 'utf8'),
);

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k) => String(v[k] ?? ''));
const one = (v: number) => v.toFixed(1);
const plural = (forms: readonly string[], n: number) => (n === 1 ? forms[0] : forms[1]);

/** OG image URL for a city; set by scripts/og.ts (phase d) via dist/og/index.json, else the generic image. */
const ogIndex: { date?: string; cities?: string[] } = existsSync(new URL('og/index.json', DIST))
  ? JSON.parse(readFileSync(new URL('og/index.json', DIST), 'utf8'))
  : {};
const ogSet = new Set(ogIndex.cities ?? []);
const ogImage = (id: string | null) =>
  id && ogSet.has(id) ? `${SITE_URL}/og/${ogIndex.date}/${id}.png` : `${SITE_URL}/og-default.png${ogIndex.date ? `?d=${ogIndex.date}` : ''}`;

function head(o: { title: string; desc: string; url: string; image: string; city?: string }) {
  return [
    `<link rel="canonical" href="${o.url}">`,
    o.city ? `<meta name="st-city" content="${o.city}">` : '',
    `<meta property="og:type" content="website">`,
    `<meta property="og:site_name" content="${esc(en.brand)}">`,
    `<meta property="og:title" content="${esc(o.title)}">`,
    `<meta property="og:description" content="${esc(o.desc)}">`,
    `<meta property="og:url" content="${o.url}">`,
    `<meta property="og:image" content="${o.image}">`,
    `<meta property="og:image:width" content="1200">`,
    `<meta property="og:image:height" content="630">`,
    `<meta name="twitter:card" content="summary_large_image">`,
    `<meta name="twitter:image" content="${o.image}">`,
  ]
    .filter(Boolean)
    .join('\n');
}

function hero(name: string, y: number | null) {
  const v = y ?? 0;
  return `<h1 class="city" id="city">${esc(name)}</h1>
  <p class="num" id="num" aria-live="off"><span id="num-main">${one(v)}</span><span class="num-tail" id="num-tail" aria-hidden="true"></span></p>
  <p class="lbl"><span id="lbl">${esc(plural(en.hero_label_yday, v))}</span><span class="lbl-sub" id="lbl-sub">${esc(en.hero_label_yday_sub)}</span></p>
  <p class="yday" id="yday">&nbsp;</p>`;
}

const tpl = readFileSync(new URL('index.html', DIST), 'utf8');
const swap = (html: string, tag: string, body: string) =>
  html.replace(new RegExp(`<!--ssr:${tag}-->[\\s\\S]*?<!--/ssr:${tag}-->`), body);

let n = 0;
for (const r of summary.rows) {
  const [id, name, , , , , y] = r;
  const nStr = y == null ? '–' : one(y);
  const title = fill(en.city_title, { city: name, n: nStr });
  const desc = fill(en.city_desc, { city: name, n: nStr });
  let html = swap(tpl, 'head', head({ title, desc, url: `${SITE_URL}/${id}`, image: ogImage(id), city: id }));
  html = swap(html, 'hero', hero(name, y));
  html = html.replace(/<title>[^<]*<\/title>/, `<title>${esc(title)}</title>`);
  html = html.replace(/<meta name="description" content="[^"]*">/, `<meta name="description" content="${esc(desc)}">`);
  writeFileSync(new URL(`${id}.html`, DIST), html);
  n++;
}

// Home page: generic OG tags, Delhi pre-rendered (JS swaps in the visitor's city).
const delhi = summary.rows.find((r) => r[0] === 'delhi');
let home = swap(tpl, 'head', head({ title: en.page_title, desc: en.page_desc, url: `${SITE_URL}/`, image: ogImage(null) }));
home = swap(home, 'hero', hero('Delhi', delhi?.[6] ?? null));
writeFileSync(new URL('index.html', DIST), home);

// 404: same app; it reads the path and falls back to Delhi for unknown cities.
writeFileSync(new URL('404.html', DIST), home.replace('<link rel="canonical"', '<meta name="robots" content="noindex"><link rel="x-canonical"'));

const urls = ['', 'methodology/', ...summary.rows.map((r) => r[0])];
writeFileSync(
  new URL('sitemap.xml', DIST),
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls
    .map((u) => `<url><loc>${SITE_URL}/${u}</loc><lastmod>${summary.lastDate}</lastmod></url>`)
    .join('\n')}\n</urlset>\n`,
);
writeFileSync(new URL('robots.txt', DIST), `User-agent: *\nAllow: /\nSitemap: ${SITE_URL}/sitemap.xml\n`);
console.log(`Wrote ${n} city pages, index.html, 404.html, sitemap.xml`);
