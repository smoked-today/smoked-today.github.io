// Last-30-days bar chart (hand-rolled SVG) + "this winter so far" total.
import type { CityData } from './data.ts';
import { t, nf0, nf1, fmtDate } from './i18n/index.ts';

const $ = (id: string) => document.getElementById(id)!;
const NS = 'http://www.w3.org/2000/svg';
let current: CityData | null = null;

const addDays = (iso: string, n: number) => new Date(Date.parse(iso + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);

export function renderTrend(c: CityData) {
  current = c;
  $('trend-h').textContent = t('trend_title', { city: c.name });
  $('winter-n').textContent = nf0.format(c.seasonTotal);
  $('winter-sub').textContent =
    t('trend_winter_sub', { date: fmtDate(c.seasonFrom, { month: 'long', day: 'numeric' }) }) +
    '. ' +
    t('trend_packs', { packs: nf0.format(Math.round(c.seasonTotal / 20)) });

  const dates = c.last30.map((_, i) => addDays(c.last30From, i));
  $('trend-table').innerHTML =
    `<table><thead><tr><th>${t('trend_date')}</th><th>${t('trend_value')}</th></tr></thead><tbody>` +
    dates.map((d, i) => `<tr><td>${fmtDate(d)}</td><td>${c.last30[i] == null ? '–' : nf1.format(c.last30[i]!)}</td></tr>`).join('') +
    '</tbody></table>';
  draw();
}

function draw() {
  const c = current;
  if (!c) return;
  const box = $('chart');
  const W = Math.max(280, box.clientWidth);
  const H = Math.round(Math.min(240, Math.max(170, W * 0.42)));
  const m = { t: 26, r: 4, b: 24, l: 30 };
  const iw = W - m.l - m.r;
  const ih = H - m.t - m.b;
  const vals = c.last30;
  const n = vals.length;
  const max = Math.max(1, ...vals.map((v) => v ?? 0));
  // Nice y ticks
  const step = max <= 2 ? 0.5 : max <= 5 ? 1 : max <= 12 ? 2 : max <= 30 ? 5 : 10;
  const top = Math.ceil(max / step) * step;
  const y = (v: number) => m.t + ih - (v / top) * ih;
  const bw = iw / n;
  const gap = 2;
  const peak = vals.reduce<number>((bi, v, i) => ((v ?? -1) > (vals[bi] ?? -1) ? i : bi), 0);
  const last = n - 1;

  let s = `<svg xmlns="${NS}" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${t('trend_desc')}">`;
  s += `<defs><linearGradient id="bar-hi" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffa060"/><stop offset="1" stop-color="#e2501a"/></linearGradient><linearGradient id="bar-lo" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="rgba(255,106,43,.55)"/><stop offset="1" stop-color="rgba(255,106,43,.18)"/></linearGradient></defs>`;
  for (let v = 0; v <= top + 1e-9; v += step) {
    s += `<line x1="${m.l}" x2="${W - m.r}" y1="${y(v)}" y2="${y(v)}" stroke="rgba(233,237,242,${v === 0 ? 0.25 : 0.07})"/>`;
    s += `<text x="${m.l - 6}" y="${y(v) + 4}" text-anchor="end" font-size="11" fill="#8f99a8">${nf1.format(v).replace(/\.0$/, '')}</text>`;
  }
  vals.forEach((v, i) => {
    if (v == null) return;
    const x = m.l + i * bw + gap / 2;
    const w = Math.max(1, bw - gap);
    const h = Math.max(1, (v / top) * ih);
    const r = Math.min(4, w / 2, h);
    const y0 = m.t + ih;
    const fill = i === peak || i === last ? 'url(#bar-hi)' : 'url(#bar-lo)';
    s += `<path d="M${x},${y0}V${y0 - h + r}Q${x},${y0 - h} ${x + r},${y0 - h}H${x + w - r}Q${x + w},${y0 - h} ${x + w},${y0 - h + r}V${y0}Z" fill="${fill}"/>`;
  });
  // Direct labels: peak and latest only.
  const label = (i: number, txt: string) => {
    const v = vals[i];
    if (v == null) return;
    const cx = Math.min(W - m.r - 2, Math.max(m.l + 2, m.l + (i + 0.5) * bw));
    const anchor = cx > W - 40 ? 'end' : cx < m.l + 30 ? 'start' : 'middle';
    s += `<text x="${cx}" y="${y(v) - 7}" text-anchor="${anchor}" font-size="13" font-weight="600" fill="#e9edf2">${txt}</text>`;
  };
  label(peak, nf1.format(vals[peak]!));
  if (last !== peak) label(last, nf1.format(vals[last] ?? 0));
  for (const i of [0, Math.floor(n / 2), n - 1]) {
    const cx = m.l + (i + 0.5) * bw;
    s += `<text x="${cx}" y="${H - 6}" text-anchor="${i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'}" font-size="11" fill="#8f99a8">${fmtDate(addDays(c.last30From, i))}</text>`;
  }
  s += `<rect class="hit" x="${m.l}" y="${m.t}" width="${iw}" height="${ih}" fill="transparent"/></svg><div class="tt" hidden></div>`;
  box.innerHTML = s;

  const svg = box.querySelector('svg')!;
  const tt = box.querySelector<HTMLElement>('.tt')!;
  svg.addEventListener('pointermove', (e) => {
    const r = svg.getBoundingClientRect();
    const i = Math.floor((e.clientX - r.left - m.l) / bw);
    const v = vals[i];
    if (i < 0 || i >= n || v == null) return void (tt.hidden = true);
    tt.innerHTML = `<b>${nf1.format(v)}</b> ${t('cig', {}, v)} · ${fmtDate(addDays(c.last30From, i))}`;
    tt.style.left = `${Math.min(W - 70, Math.max(70, m.l + (i + 0.5) * bw))}px`;
    tt.style.top = `${y(v) - 8}px`;
    tt.hidden = false;
  });
  svg.addEventListener('pointerleave', () => (tt.hidden = true));
}

let rt = 0;
new ResizeObserver(() => {
  cancelAnimationFrame(rt);
  rt = requestAnimationFrame(draw);
}).observe(document.getElementById('chart')!);
