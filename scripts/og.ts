// Post-build: Open Graph images (1200×630 PNG) for every city with yesterday's real number,
// plus a generic og-default.png. Runs after `vite build`, before scripts/pages.ts.
//   dist/og/<date>/<id>.png   (the date is in the URL so WhatsApp/X never show a stale preview)
//   dist/og/index.json        { date, cities: [...] } — read by scripts/pages.ts
// If generating every city ever gets too slow, set OG_LIMIT (e.g. 200): the largest cities get
// images and the rest fall back to og-default.png.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import satori from 'satori';
import { Resvg } from '@resvg/resvg-js';
import { en } from '../src/i18n/en.ts';

const DIST = new URL('../dist/', import.meta.url);
const W = 1200;
const H = 630;
const LIMIT = Number(process.env.OG_LIMIT || Infinity);
const GLOW = process.env.OG_GLOW !== '0'; // the soft ember glow roughly doubles PNG size
const SITE_HOST = new URL(process.env.SITE_URL || 'http://localhost:4173').host;

const font = (pkg: string, file: string) => readFileSync(new URL(`../node_modules/@fontsource/${pkg}/files/${file}`, import.meta.url));
const fonts = [
  { name: 'Big Shoulders', data: font('big-shoulders-display', 'big-shoulders-display-latin-800-normal.woff'), weight: 800 as const, style: 'normal' as const },
  { name: 'Public Sans', data: font('public-sans', 'public-sans-latin-400-normal.woff'), weight: 400 as const, style: 'normal' as const },
  { name: 'Public Sans', data: font('public-sans', 'public-sans-latin-600-normal.woff'), weight: 600 as const, style: 'normal' as const },
];

type Row = [string, string, string, string, number, number, number | null, number | null, number];
const summary: { rows: Row[]; countries: Record<string, string>; lastDate: string } = JSON.parse(
  readFileSync(new URL('data/summary.json', DIST), 'utf8'),
);

// Minimal hyperscript for satori (no React needed).
type Node = { type: string; props: Record<string, unknown> };
const h = (type: string, style: Record<string, unknown>, ...children: (Node | string | null | false)[]): Node => ({
  type,
  props: { style: { display: 'flex', ...style }, children: children.filter((c) => c !== null && c !== false) },
});

const C = { bg: '#05070c', ink: '#e9edf2', mute: '#8f99a8', ember: '#ff6a2b', hot: '#ffd9b0', paper: '#eae4da', filter: '#d9a066' };
const dateLabel = new Date(summary.lastDate + 'T12:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

/** One cigarette, lying flat; `burn` 0..1 is how much is smoked (ash + ember at the tip). */
function cigarette(burn: number, w: number): Node {
  const hgt = Math.round(w / 8);
  const filt = Math.round(w * 0.22);
  const len = w - filt - 10;
  const left = Math.round(len * (1 - burn));
  return h('div', { width: w, height: hgt, alignItems: 'center' },
    h('div', { width: filt, height: hgt, background: C.filter, borderRadius: '5px 0 0 5px' }),
    left > 0 ? h('div', { width: left, height: hgt, background: C.paper }) : null,
    h('div', { width: 4, height: hgt, background: '#8a8178' }),
    h('div', { width: 6, height: hgt, background: C.ember, borderRadius: '0 4px 4px 0' }),
  );
}

/** Up to 20 cigarettes: one column of up to 10, two columns beyond that; a partly smoked one for the fraction. */
function cigGrid(n: number): Node {
  const shown = Math.min(n, 20);
  const full = Math.floor(shown);
  const frac = shown - full;
  const two = shown > 10;
  const w = two ? 190 : 300;
  const items: Node[] = [];
  for (let i = 0; i < full; i++) items.push(cigarette(0, w));
  if (frac >= 0.05 && items.length < 20) items.push(cigarette(1 - frac, w));
  if (!items.length) items.push(cigarette(0.95, w));
  const gap = two ? 14 : 16;
  const col = (xs: Node[]) => h('div', { flexDirection: 'column', gap }, ...xs);
  return h('div', { flexDirection: 'column', alignItems: 'flex-end', gap: 16 },
    h('div', { gap: 22 }, col(items.slice(0, 10)), two ? col(items.slice(10)) : null),
    n > 20 ? h('div', { color: C.mute, fontSize: 24 }, `+${Math.round(n - 20)} more`) : null,
  );
}

function card(name: string, where: string, v: number): Node {
  const num = v.toFixed(1);
  return h('div', {
      width: W, height: H, boxSizing: 'border-box', background: C.bg, color: C.ink, fontFamily: 'Public Sans', padding: '52px 64px',
      ...(GLOW ? { backgroundImage: 'radial-gradient(circle at 26% 56%, rgba(255,106,43,0.22), rgba(5,7,12,0) 46%)' } : {}),
    },
    h('div', { flexDirection: 'column', flex: 1 },
      h('div', { fontFamily: 'Big Shoulders', fontSize: 34, color: C.mute, letterSpacing: 1 }, h('span', { color: C.ink }, 'Smoked'), ' Today'),
      h('div', { fontFamily: 'Big Shoulders', fontSize: name.length > 14 ? 60 : 76, lineHeight: 1, marginTop: 22 }, name),
      h('div', { fontSize: 22, color: C.mute, marginTop: 4 }, where),
      h('div', { fontFamily: 'Big Shoulders', fontSize: 200, lineHeight: 0.86, color: C.ember, marginTop: 10 }, num),
      h('div', { fontSize: 34, fontWeight: 600, marginTop: 10 }, `${v === 1 ? en.cig[0] : en.cig[1]} yesterday`),
      h('div', { fontSize: 26, color: C.mute }, en.hero_label_yday_sub),
      h('div', { flex: 1 }),
      h('div', { fontSize: 19, color: C.mute }, `${dateLabel} · Model estimate (CAMS via Open-Meteo) · ${SITE_HOST}`),
    ),
    h('div', { width: 440, alignItems: 'center', justifyContent: 'flex-end' }, cigGrid(v)),
  );
}

function generic(): Node {
  return h('div', {
      width: W, height: H, boxSizing: 'border-box', background: C.bg, color: C.ink, fontFamily: 'Public Sans', padding: '64px',
      flexDirection: 'column', justifyContent: 'center',
      backgroundImage: 'radial-gradient(circle at 30% 55%, rgba(255,106,43,0.22), rgba(5,7,12,0) 50%)',
    },
    h('div', { fontFamily: 'Big Shoulders', fontSize: 40, color: C.mute }, h('span', { color: C.ink }, 'Smoked'), ' Today'),
    h('div', { fontFamily: 'Big Shoulders', fontSize: 104, lineHeight: 1, marginTop: 28, maxWidth: 980 }, 'How many cigarettes did your air make you smoke today?'),
    h('div', { fontSize: 30, color: C.mute, marginTop: 28 }, `22 µg/m³ of PM2.5 for a day ≈ 1 cigarette · 1,000+ cities · ${SITE_HOST}`),
  );
}

async function png(node: Node): Promise<Buffer> {
  const svg = await satori(node as never, { width: W, height: H, fonts });
  return new Resvg(svg, { fitTo: { mode: 'width', value: W } }).render().asPng();
}

const t0 = Date.now();
const dir = new URL(`og/${summary.lastDate}/`, DIST);
mkdirSync(dir, { recursive: true });
writeFileSync(new URL('og-default.png', DIST), await png(generic()));

const made: string[] = [];
let bytes = 0;
for (const r of summary.rows) {
  if (made.length >= LIMIT) break;
  const [id, name, region, cc, , , y] = r;
  if (y == null) continue;
  const where = cc === 'IN' ? `${region}, India` : summary.countries[cc] ?? cc;
  const buf = await png(card(name, where, y));
  writeFileSync(new URL(`${id}.png`, dir), buf);
  bytes += buf.length;
  made.push(id);
}
writeFileSync(new URL('og/index.json', DIST), JSON.stringify({ date: summary.lastDate, cities: made }));
const s = (Date.now() - t0) / 1000;
console.log(`OG images: ${made.length} in ${s.toFixed(1)} s (${((s / Math.max(1, made.length)) * 1000).toFixed(0)} ms each), ${(bytes / 1048576).toFixed(1)} MB total`);
