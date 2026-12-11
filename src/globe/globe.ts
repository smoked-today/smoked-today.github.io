// The globe: a port of design-reference/globe-preview.html onto real data.
// Lazy-loaded chunk (d3-geo + topojson-client bundled from npm, no CDN).
// d3-geo orthographic on a 2D canvas, with a flat Equal Earth toggle that uses the
// same drawing code. City glows are pre-rendered sprites drawn with 'lighter'.
import './globe.css';
import { geoOrthographic, geoEqualEarth, geoPath, geoGraticule10, geoDistance, type GeoProjection } from 'd3-geo';
import { feature } from 'topojson-client';
import type { Topology, GeometryCollection } from 'topojson-specification';
import { BASE, R, type Summary } from '../data.ts';
import { t, nf0, nf1, fmtDate } from '../i18n/index.ts';

export interface GlobeOptions {
  summary: Summary;
  cityId: string;
  /** Called when the whole-number day under the scrubber changes. values[i] = cigarettes, summary row order. */
  onDay: (iso: string, values: (number | null)[], isToday: boolean) => void;
  /** Called when the user selects a city on the globe. */
  onSelect: (id: string) => void;
}
export interface GlobeApi {
  select(id: string, fly: boolean): void;
}

const NONE = 255;
const PLAY = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4.5v15l13-7.5z"/></svg>';
const PAUSE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4h4.5v16H6zM13.5 4H18v16h-4.5z"/></svg>';
const addDays = (iso: string, n: number) => new Date(Date.parse(iso + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

const rng = (s: number) => () => {
  s |= 0;
  s = (s + 0x6d2b79f5) | 0;
  let x = Math.imul(s ^ (s >>> 15), 1 | s);
  x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
  return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
};
function sprite(stops: [number, string][]) {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const x = c.getContext('2d')!;
  const gr = x.createRadialGradient(64, 64, 0, 64, 64, 64);
  stops.forEach(([o, k]) => gr.addColorStop(o, k));
  x.fillStyle = gr;
  x.fillRect(0, 0, 128, 128);
  return c;
}

export async function mountGlobe(stage: HTMLElement, o: GlobeOptions): Promise<GlobeApi> {
  const S = o.summary;
  const rows = S.rows;
  const N = rows.length;

  // Phones get a simplified outline (2.6k vs 13k points): the land path is most of each frame's cost.
  const landFile = innerWidth < 640 ? 'land-lo.json' : 'land.json';
  const [binBuf, topo] = await Promise.all([
    fetch(BASE + 'data/season.bin').then((r) => r.arrayBuffer()),
    fetch(BASE + landFile).then((r) => r.json() as Promise<Topology<{ land: GeometryCollection }>>),
  ]);
  const bin = new Uint8Array(binBuf);
  const F = Math.floor(bin.length / N); // frames: season days + today's estimate
  const D = F - 1; // last frame index (today)
  let land = feature(topo, topo.objects.land);
  let landHi = landFile === 'land.json';
  const lon = Float32Array.from(rows, (r) => r[R.lon]);
  const lat = Float32Array.from(rows, (r) => r[R.lat]);
  // Density weighting: India alone has 500+ cities, and additive glows saturate to white.
  // Each glow is dimmed by sqrt(neighbours within 120 km) and shrunk a little.
  const dA = new Float32Array(N);
  const dZ = new Float32Array(N);
  {
    const cosL = Float32Array.from(lat, (l) => Math.cos((l * Math.PI) / 180));
    for (let i = 0; i < N; i++) {
      let n = 0;
      for (let j = 0; j < N; j++) {
        const dLat = lat[j] - lat[i];
        if (dLat > 1.1 || dLat < -1.1) continue;
        let dLon = Math.abs(lon[j] - lon[i]);
        if (dLon > 180) dLon = 360 - dLon;
        const x = dLon * cosL[i];
        if (x * x + dLat * dLat < 1.08 * 1.08) n++; // ~120 km
      }
      dA[i] = 1 / Math.sqrt(n);
      dZ[i] = 1 / Math.pow(n, 0.2);
    }
  }
  // season.bin is quantised to 1/8 cigarette; yesterday and today use the exact values from summary.json
  // so the globe, leaderboard and hero agree.
  const exact = (d: number, i: number) => (d === D - 1 ? rows[i][R.y] : d === D ? rows[i][R.t] : undefined);
  const raw = (i: number, d: number) => {
    const e = exact(d, i);
    if (e !== undefined) return e == null ? -1 : e;
    const b = bin[d * N + i];
    return b === NONE ? -1 : b / 8;
  };
  // Cumulative season totals per city (excluding the partial "today" frame).
  const cum = new Float32Array(N * F);
  for (let i = 0; i < N; i++) {
    let s = 0;
    for (let d = 0; d < F; d++) {
      const v = raw(i, d);
      if (v > 0 && d < D) s += v;
      cum[d * N + i] = s;
    }
  }
  // Interpolated value between days; missing days borrow their neighbour.
  const val = (i: number, tt: number) => {
    const a = Math.floor(tt);
    const b = Math.min(D, a + 1);
    const f = tt - a;
    let va = raw(i, a);
    let vb = raw(i, b);
    if (va < 0) va = vb;
    if (vb < 0) vb = va;
    return va < 0 ? 0 : va * (1 - f) + vb * f;
  };
  const dateOf = (d: number) => addDays(S.seasonFrom, Math.round(d));
  const fd = (d: number) => (Math.round(d) >= D ? t('globe_today') : fmtDate(dateOf(d)));

  // ---------- DOM ----------
  stage.innerHTML = `
<canvas class="sky" aria-hidden="true"></canvas>
<canvas class="gl" role="img" aria-label="${esc(t('globe_aria'))}"></canvas>
<div class="g-read">
  <p class="g-kicker">${esc(t('globe_kicker'))}</p>
  <h2 class="g-city"></h2>
  <p class="g-num">&nbsp;</p>
  <p class="g-lbl">&nbsp;</p>
  <p class="g-sub">&nbsp;</p>
  <a class="g-open" href="#"></a>
</div>
<p class="sr g-live" aria-live="polite"></p>
<div class="g-ctrl">
  <button class="g-proj" type="button" aria-pressed="false">${esc(t('globe_flat'))}</button>
  <div class="g-zoom" role="group" aria-label="${esc(t('globe_zoom'))}">
    <button class="g-zin" type="button" aria-label="${esc(t('globe_zoom_in'))}">+</button>
    <button class="g-zout" type="button" aria-label="${esc(t('globe_zoom_out'))}" disabled>−</button>
  </div>
</div>
<p class="g-hint" aria-hidden="true">${esc(t(matchMedia('(pointer: coarse)').matches ? 'globe_zoom_hint_touch' : 'globe_zoom_hint'))}</p>
<div class="g-tip"></div>
<div class="g-rail">
  <button class="g-play" type="button" aria-label="${esc(t('globe_play'))}">${PLAY}</button>
  <div class="g-track"><input type="range" min="0" max="${D}" step="0.01" value="${D - 1}" aria-label="${esc(t('globe_scrub'))}"><div class="g-ticks"></div></div>
  <div class="g-date"></div>
</div>`;
  const q = <T extends Element>(s: string) => stage.querySelector(s) as T;
  const sky = q<HTMLCanvasElement>('.sky');
  const gl = q<HTMLCanvasElement>('.gl');
  const sx = sky.getContext('2d')!;
  const g = gl.getContext('2d')!;
  const tip = q<HTMLElement>('.g-tip');
  const rc = q<HTMLElement>('.g-city');
  const rn = q<HTMLElement>('.g-num');
  const rl = q<HTMLElement>('.g-lbl');
  const rs = q<HTMLElement>('.g-sub');
  const ro = q<HTMLAnchorElement>('.g-open');
  const live = q<HTMLElement>('.g-live');
  const pp = q<HTMLButtonElement>('.g-play');
  const sl = q<HTMLInputElement>('.g-track input');
  const dt = q<HTMLElement>('.g-date');
  const pj = q<HTMLButtonElement>('.g-proj');
  const zin = q<HTMLButtonElement>('.g-zin');
  const zout = q<HTMLButtonElement>('.g-zout');
  const hint = q<HTMLElement>('.g-hint');
  // Month ticks
  const ticks: string[] = [];
  for (let d = 0; d <= D; d++) {
    const iso = dateOf(d);
    if (iso.endsWith('-01')) ticks.push(`<span style="left:${((d / D) * 100).toFixed(1)}%">${fmtDate(iso)}</span>`);
  }
  q<HTMLElement>('.g-ticks').innerHTML = ticks.join('');

  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const small = matchMedia('(max-width: 639px)').matches;
  const MAX_P = reduce ? 0 : small ? 180 : 420;

  const EMB = sprite([[0, 'rgba(255,214,170,1)'], [0.06, 'rgba(255,140,60,.85)'], [0.3, 'rgba(230,75,28,.3)'], [0.65, 'rgba(170,40,15,.07)'], [1, 'rgba(140,25,10,0)']]);
  const AMB = sprite([[0, 'rgba(255,232,200,1)'], [0.12, 'rgba(255,180,95,.75)'], [0.4, 'rgba(220,120,45,.18)'], [1, 'rgba(160,80,20,0)']]);
  const COOL = sprite([[0, 'rgba(225,238,250,1)'], [0.16, 'rgba(160,198,230,.55)'], [0.45, 'rgba(95,145,195,.12)'], [1, 'rgba(60,100,150,0)']]);
  const SMOKE = sprite([[0, 'rgba(205,188,170,.42)'], [0.5, 'rgba(180,165,150,.16)'], [1, 'rgba(160,145,130,0)']]);

  const ortho = geoOrthographic().precision(0.6).clipAngle(90);
  const flatP = geoEqualEarth().precision(0.6);
  let pr: GeoProjection = ortho;
  let flat = false;
  const path = geoPath(pr, g);
  const grat = geoGraticule10();
  const SPHERE = { type: 'Sphere' } as const;

  let W = 800, H = 700, R0 = 300, cx = 400, cy = 350, dpr = 1;
  // Zoom: 1 = whole globe. `zoom` eases towards `zoomT`. Flat map pans vertically by panY px.
  const ZMAX = 10;
  let zoom = 1, zoomT = 1, panY = 0, flatBase = 1, fcx = 0, fcy = 0;
  let sel = Math.max(0, rows.findIndex((r) => r[R.id] === o.cityId));
  let rot: [number, number, number] = [-lon[sel], -Math.max(-55, Math.min(55, lat[sel])) * 0.85, 0];
  let day = D - 1; // open on yesterday, the latest complete day
  let lastDraw = 0;
  let shown = 0, playing = false, hovering = false, vel = 0, lastI = -1e9, lastT = 0, lastDay = -1;
  let drag: { x: number; y: number; r: [number, number, number]; moved: boolean; lx: number; t: number; py: number } | null = null;
  let tween: { f: (u: number) => [number, number]; t0: number; ms: number } | null = null;
  const vis: [number, number, number, number][] = [];
  type P = { lo: number; la: number; age: number; life: number; dl: number; dy: number; s: number; a: number };
  const parts: P[] = [];

  function layout() {
    if (W >= 1180) { R0 = Math.min(H * 0.4, W * 0.24); cx = W * 0.56; cy = H * 0.47; }
    else if (W >= 640) { R0 = Math.min(H * 0.38, W * 0.33); cx = W * 0.6; cy = H * 0.5; }
    else { R0 = Math.min(W * 0.47, H * 0.29); cx = W * 0.5; cy = H * 0.62; }
    if (flat) {
      // Wide screens: keep the map clear of the readout on the left.
      const wide = W >= 900;
      const w = wide ? W * 0.7 : W * 0.98;
      flatP.fitWidth(w, SPHERE);
      const h = w / 1.95; // Equal Earth aspect ratio ≈ 2:1
      flatBase = flatP.scale();
      fcx = wide ? W * 0.62 : W / 2;
      fcy = Math.min(H * (wide ? 0.5 : 0.6), H - 110 - h / 2);
    }
  }
  function stars() {
    sx.setTransform(dpr, 0, 0, dpr, 0, 0);
    sx.clearRect(0, 0, W, H);
    const r = rng(42);
    for (let k = 0; k < Math.round((W * H) / 5200); k++) {
      sx.globalAlpha = 0.12 + r() * 0.45;
      sx.fillStyle = r() < 0.15 ? '#ffd9b0' : '#cfe0f5';
      const z = 0.4 + r() * 1.1;
      sx.beginPath();
      sx.arc(r() * W, r() * H, z / 2 + 0.2, 0, 7);
      sx.fill();
    }
    sx.globalAlpha = 1;
  }
  function size() {
    const b = stage.getBoundingClientRect();
    W = b.width;
    H = b.height;
    dpr = Math.min(2, devicePixelRatio || 1);
    for (const c of [sky, gl]) {
      c.width = Math.round(W * dpr);
      c.height = Math.round(H * dpr);
    }
    layout();
    stars();
    dirty = true;
  }

  /** Is (lon, lat) on the visible hemisphere? Returns an edge fade 0..1, or -1 if hidden. */
  const ctr = (): [number, number] => [-rot[0], -rot[1]];
  function facing(lo: number, la: number, c: [number, number], lim: number) {
    if (flat) return 1;
    const d = geoDistance([lo, la], c);
    return d > lim ? -1 : Math.min(1, (lim - d) / 0.3);
  }

  function frame() {
    const Rr = R0 * zoom; // zoomed globe radius for everything drawn below
    if (flat) flatP.scale(flatBase * zoom).translate([fcx, fcy + panY]).rotate([rot[0], 0, 0]);
    else ortho.scale(R0 * zoom).translate([cx, cy]).rotate(rot);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    g.globalCompositeOperation = 'source-over';
    g.globalAlpha = 1;
    // Glows grow with sqrt(zoom) while distances grow with zoom, so dense regions separate.
    const k = (flat ? flatBase / 260 : R0 / 300) * Math.sqrt(zoom);
    let gr: CanvasGradient;
    if (!flat) {
      // Atmosphere rim and ocean.
      gr = g.createRadialGradient(cx, cy, Rr * 0.97, cx, cy, Rr * 1.24);
      gr.addColorStop(0, 'rgba(100,145,205,.34)');
      gr.addColorStop(0.3, 'rgba(70,110,170,.12)');
      gr.addColorStop(1, 'rgba(40,70,120,0)');
      g.fillStyle = gr;
      g.beginPath();
      g.arc(cx, cy, Rr * 1.24, 0, 7);
      g.fill();
      gr = g.createRadialGradient(cx - Rr * 0.35, cy - Rr * 0.42, Rr * 0.05, cx, cy, Rr);
      gr.addColorStop(0, '#111c2c');
      gr.addColorStop(1, '#060a11');
      g.fillStyle = gr;
      g.beginPath();
      g.arc(cx, cy, Rr, 0, 7);
      g.fill();
    } else {
      g.beginPath();
      path(SPHERE);
      g.fillStyle = '#0a111c';
      g.fill();
      g.strokeStyle = 'rgba(140,180,230,.22)';
      g.lineWidth = 1;
      g.stroke();
    }
    g.beginPath();
    path(grat);
    g.strokeStyle = 'rgba(160,190,230,.05)';
    g.lineWidth = 0.6;
    g.stroke();
    g.beginPath();
    path(land);
    g.fillStyle = '#1c2633';
    g.fill();
    g.strokeStyle = 'rgba(150,180,215,.26)';
    g.lineWidth = 0.6;
    g.stroke();

    const c = ctr();
    for (const p of parts) {
      const e = facing(p.lo, p.la, c, 1.5);
      if (e < 0) continue;
      const xy = pr([p.lo, p.la]);
      if (!xy) continue;
      const a = Math.sin((Math.PI * p.age) / p.life) * p.a * e;
      const z = (26 + p.age * 0.05) * k * p.s;
      g.globalAlpha = a;
      g.drawImage(SMOKE, xy[0] - z / 2, xy[1] - z / 2, z, z);
    }
    g.globalAlpha = 1;
    if (!flat) {
      // Limb shading and rim line.
      gr = g.createRadialGradient(cx, cy, Rr * 0.5, cx, cy, Rr);
      gr.addColorStop(0, 'rgba(0,0,0,0)');
      gr.addColorStop(1, 'rgba(0,0,0,.5)');
      g.fillStyle = gr;
      g.beginPath();
      g.arc(cx, cy, Rr, 0, 7);
      g.fill();
      g.beginPath();
      g.arc(cx, cy, Rr, 0, 7);
      g.strokeStyle = 'rgba(140,180,230,.22)';
      g.lineWidth = 1;
      g.stroke();
    }
    g.globalCompositeOperation = 'lighter';
    vis.length = 0;
    // Dense regions (1,000 cities) need smaller glows than the reference's 120.
    const kk = k * 0.78;
    for (let i = 0; i < N; i++) {
      const e = facing(lon[i], lat[i], c, 1.53);
      if (e < 0) continue;
      const xy = pr([lon[i], lat[i]]);
      if (!xy || xy[0] < -60 || xy[0] > W + 60 || xy[1] < -60 || xy[1] > H + 60) continue;
      const v = val(i, day);
      let s: HTMLCanvasElement, z: number, a: number;
      if (v < 1.5) { s = COOL; z = (9 + v * 9) * kk; a = 0.6; }
      else if (v < 5) { s = AMB; z = (14 + v * 8) * kk; a = 0.5; }
      else { s = EMB; z = (16 + v * 8) * kk; a = 0.4; }
      z *= dZ[i];
      g.globalAlpha = Math.min(1, a * e * dA[i] * 1.15);
      g.drawImage(s, xy[0] - z / 2, xy[1] - z / 2, z, z);
      vis.push([xy[0], xy[1], Math.max(9, z * 0.18), i]);
    }
    g.globalCompositeOperation = 'source-over';
    g.globalAlpha = 1;
    if (facing(lon[sel], lat[sel], c, 1.5) >= 0) {
      const xy = pr([lon[sel], lat[sel]]);
      if (xy) {
        g.beginPath();
        g.arc(xy[0], xy[1], 14 * k + 3, 0, 7);
        g.strokeStyle = 'rgba(255,217,176,.85)';
        g.lineWidth = 1.5;
        g.stroke();
      }
    }
  }

  // Smog drifts east off the worst cities. Spawn checks are amortised over a subset per frame.
  let spawnCursor = 0;
  function spawn(dtm: number) {
    if (!MAX_P || parts.length >= MAX_P) return;
    const step = Math.ceil(N / 4);
    for (let n = 0; n < step; n++) {
      const i = (spawnCursor + n) % N;
      const v = val(i, day);
      if (v < 3.5) continue;
      if (Math.random() < v * dtm * 4 * 0.00011 * dA[i] * 1.5) {
        const r = Math.random();
        parts.push({
          lo: lon[i] + (Math.random() - 0.5) * 0.6, la: lat[i] + (Math.random() - 0.5) * 0.6, age: 0,
          life: 2600 + r * 2600, dl: 0.0009 + r * 0.0008, dy: (Math.random() - 0.5) * 0.0005,
          s: 0.7 + Math.random() * 0.8, a: Math.min(0.6, 0.1 + v * 0.03),
        });
        if (parts.length >= MAX_P) break;
      }
    }
    spawnCursor = (spawnCursor + step) % N;
  }
  function drift(dtm: number) {
    for (let j = parts.length - 1; j >= 0; j--) {
      const p = parts[j];
      p.age += dtm;
      p.lo += p.dl * dtm;
      p.la += p.dy * dtm;
      if (p.age > p.life) parts.splice(j, 1);
    }
  }

  function readout(dtm: number) {
    const v = val(sel, day);
    shown += (v - shown) * Math.min(1, dtm * 0.006);
    if (Math.abs(v - shown) < 0.02) shown = v;
    rn.textContent = nf1.format(shown);
    const d = Math.round(day);
    rs.textContent = t('globe_since', { n: nf0.format(cum[Math.min(d, D) * N + sel]), date: fmtDate(S.seasonFrom) });
    rl.textContent = d >= D ? t('globe_lbl_today', {}, v) : t('globe_lbl_on', { date: fmtDate(dateOf(d)) }, v);
    dt.textContent = fd(day);
  }
  function rank() {
    const d = Math.round(day);
    if (d === lastDay) return;
    lastDay = d;
    const values = new Array<number | null>(N);
    for (let i = 0; i < N; i++) {
      const v = raw(i, d);
      values[i] = v < 0 ? null : v;
    }
    o.onDay(dateOf(d), values, d >= D);
  }
  function select(i: number, fly: boolean, fromUser = false) {
    if (i < 0) return;
    sel = i;
    const r = rows[i];
    rc.textContent = r[R.name];
    ro.textContent = t('globe_open', { city: r[R.name] });
    ro.href = `${BASE}${r[R.id]}`;
    const v = val(i, day);
    live.textContent = t('globe_selected', { city: r[R.name], n: nf1.format(v), date: fd(day) });
    if (fromUser) o.onSelect(r[R.id]);
    dirty = true;
    if (!fly) return;
    let tl = -lon[i];
    while (tl - rot[0] > 180) tl -= 360;
    while (tl - rot[0] < -180) tl += 360;
    const tilt = flat ? 0 : -Math.max(-55, Math.min(55, lat[i])) * 0.85;
    const a0 = rot[0], b0 = rot[1];
    tween = { f: (u) => [a0 + (tl - a0) * u, b0 + (tilt - b0) * u], t0: performance.now(), ms: reduce ? 1 : 1100 };
    vel = 0;
    lastI = performance.now();
  }

  function hit(e: PointerEvent) {
    const b = gl.getBoundingClientRect();
    const x = e.clientX - b.left;
    const y = e.clientY - b.top;
    let best: (typeof vis)[number] | null = null;
    let bd = 1e9;
    const slop = e.pointerType === 'touch' ? 10 : 0;
    for (const v of vis) {
      const d = Math.hypot(v[0] - x, v[1] - y);
      if (d <= v[2] + slop && d < bd) { bd = d; best = v; }
    }
    return best ? { i: best[3], x, y } : null;
  }
  function hover(e: PointerEvent) {
    const h = hit(e);
    hovering = !!h;
    if (!h) { tip.style.display = 'none'; return; }
    const r = rows[h.i];
    tip.innerHTML = `<b>${esc(r[R.name])}</b> ${esc(t('globe_tip', { n: nf1.format(val(h.i, day)) }))}`;
    tip.style.display = 'block';
    const w = tip.offsetWidth;
    tip.style.left = Math.max(6, Math.min(W - w - 6, h.x + 14)) + 'px';
    tip.style.top = Math.max(6, h.y - 44) + 'px';
  }

  // ---------- zoom ----------
  const touches = new Map<number, { x: number; y: number }>();
  let pinch: { d: number; z: number } | null = null;
  let lastTap = { t: 0, x: 0, y: 0 };
  const clampPan = () => {
    if (!flat) return (panY = 0);
    const h = (flatBase * zoom * 2.2) / 2; // half map height ≈ scale × 1.1
    const lim = Math.max(0, h - H * 0.35);
    panY = Math.max(-lim, Math.min(lim, panY));
  };
  function setZoom(z: number, instant = false) {
    zoomT = Math.max(1, Math.min(ZMAX, z));
    if (instant || reduce) zoom = zoomT;
    zin.disabled = zoomT >= ZMAX - 0.01;
    zout.disabled = zoomT <= 1.001;
    // Zoomed in, a touch drag should move the map, not scroll the page.
    gl.style.touchAction = zoomT > 1.001 ? 'none' : '';
    if (zoomT > 1.8 && !landHi) {
      landHi = true;
      fetch(BASE + 'land.json')
        .then((r) => r.json())
        .then((tp: Topology<{ land: GeometryCollection }>) => { land = feature(tp, tp.objects.land); dirty = true; wake(); })
        .catch(() => (landHi = false));
    }
    lastI = performance.now();
    dirty = true;
    wake();
  }
  /** Zoom in on a screen point: rotate it to the centre, then zoom. */
  function zoomAt(x: number, y: number, factor: number) {
    const ll = pr.invert?.([x, y]);
    if (ll && Number.isFinite(ll[0])) {
      let tl = -ll[0];
      while (tl - rot[0] > 180) tl -= 360;
      while (tl - rot[0] < -180) tl += 360;
      const tilt = flat ? 0 : Math.max(-80, Math.min(80, -ll[1]));
      const a0 = rot[0], b0 = rot[1];
      // Flat map: move the tapped latitude to the vertical centre at the new zoom.
      if (flat) panY = -(y - (fcy + panY)) * Math.min(ZMAX / zoomT, factor);
      tween = { f: (u) => [a0 + (tl - a0) * u, b0 + (tilt - b0) * u], t0: performance.now(), ms: reduce ? 1 : 600 };
    }
    setZoom(zoomT * factor);
  }
  zin.addEventListener('click', () => setZoom(zoomT * 2));
  zout.addEventListener('click', () => setZoom(zoomT / 2));
  let hintTimer = 0;
  stage.addEventListener(
    'wheel',
    (e) => {
      if (!(e.ctrlKey || e.metaKey)) {
        // Plain scroll keeps scrolling the page; show how to zoom instead.
        hint.classList.add('on');
        clearTimeout(hintTimer);
        hintTimer = window.setTimeout(() => hint.classList.remove('on'), 1400);
        return;
      }
      e.preventDefault(); // trackpad pinch arrives as ctrl+wheel
      const f = Math.exp(-Math.max(-50, Math.min(50, e.deltaY)) * 0.004); // ≈1.2× per mouse notch
      setZoom(zoomT * f, true);
    },
    { passive: false },
  );
  gl.addEventListener('dblclick', (e) => {
    const b = gl.getBoundingClientRect();
    zoomAt(e.clientX - b.left, e.clientY - b.top, e.shiftKey ? 0.5 : 2);
  });

  gl.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'touch') {
      touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touches.size === 2) {
        const [a, b] = [...touches.values()];
        pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), z: zoomT };
        drag = null;
        gl.style.touchAction = 'none';
        return;
      }
    }
    if (pinch) return;
    drag = { x: e.clientX, y: e.clientY, r: [rot[0], rot[1], 0], moved: false, lx: e.clientX, t: performance.now(), py: panY };
    tween = null;
    vel = 0;
    lastI = performance.now();
    gl.classList.add('drag');
  });
  gl.addEventListener('pointermove', (e) => {
    if (touches.has(e.pointerId)) touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && touches.size >= 2) {
      const [a, b] = [...touches.values()];
      setZoom((pinch.z * Math.hypot(a.x - b.x, a.y - b.y)) / Math.max(1, pinch.d), true);
      return;
    }
    if (drag) {
      const dx = e.clientX - drag.x;
      const dy = e.clientY - drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 4 && !drag.moved) {
        drag.moved = true;
        gl.setPointerCapture(e.pointerId);
      }
      if (!drag.moved) return;
      const s = flat ? 180 / (W * zoom) : 90 / (R0 * zoom);
      const now = performance.now();
      rot = [drag.r[0] + dx * s, flat ? 0 : Math.max(-80, Math.min(80, drag.r[1] - dy * s)), 0];
      if (flat) {
        panY = drag.py + dy;
        clampPan();
      }
      vel = ((e.clientX - drag.lx) * s) / Math.max(8, now - drag.t);
      drag.lx = e.clientX;
      drag.t = now;
      lastI = now;
      tip.style.display = 'none';
      dirty = true;
      return;
    }
    if (e.pointerType === 'mouse') hover(e);
  });
  const end = (e: PointerEvent, cancelled: boolean) => {
    touches.delete(e.pointerId);
    if (pinch) {
      if (touches.size < 2) {
        pinch = null;
        setZoom(zoomT, true);
      }
      drag = null;
      return;
    }
    gl.classList.remove('drag');
    const d = drag;
    drag = null;
    lastI = performance.now();
    if (d && !d.moved && !cancelled) {
      vel = 0;
      const b = gl.getBoundingClientRect();
      const x = e.clientX - b.left, y = e.clientY - b.top;
      // Double-tap zooms in (mouse users get dblclick).
      if (e.pointerType === 'touch' && performance.now() - lastTap.t < 320 && Math.hypot(x - lastTap.x, y - lastTap.y) < 30) {
        lastTap.t = 0;
        zoomAt(x, y, 2);
        return;
      }
      lastTap = { t: performance.now(), x, y };
      const h = hit(e);
      if (h) select(h.i, true, true);
    }
  };
  gl.addEventListener('pointerup', (e) => end(e, false));
  gl.addEventListener('pointercancel', (e) => end(e, true)); // vertical swipe → page scroll
  gl.addEventListener('pointerleave', () => {
    if (!drag) { tip.style.display = 'none'; hovering = false; }
  });

  function stop() {
    playing = false;
    pp.innerHTML = PLAY;
    pp.setAttribute('aria-label', t('globe_play'));
  }
  pp.addEventListener('click', () => {
    if (playing) return stop();
    if (day >= D - 1.01) day = 0; // from the latest days, play the whole season
    playing = true;
    pp.innerHTML = PAUSE;
    pp.setAttribute('aria-label', t('globe_pause'));
    wake();
  });
  sl.addEventListener('input', () => {
    stop();
    day = +sl.value;
    rank();
    dirty = true;
    wake();
  });
  pj.addEventListener('click', () => {
    flat = !flat;
    pr = flat ? flatP : ortho;
    path.projection(pr);
    pj.textContent = flat ? t('globe_round') : t('globe_flat');
    pj.setAttribute('aria-pressed', String(flat));
    if (flat) rot[1] = 0;
    else rot[1] = -Math.max(-55, Math.min(55, lat[sel])) * 0.85;
    panY = 0;
    layout();
    dirty = true;
    wake();
  });

  // ---------- loop, paused when off-screen or hidden ----------
  let onScreen = true;
  let running = false;
  let dirty = true;
  let raf = 0;
  const active = () => onScreen && !document.hidden;
  function loop(ts: number) {
    const dtm = Math.min(50, ts - (lastT || ts));
    lastT = ts;
    let moving = playing || !!drag || !!tween || parts.length > 0 || Math.abs(vel) > 0.0005;
    if (zoom !== zoomT) {
      zoom += (zoomT - zoom) * Math.min(1, dtm * 0.012);
      if (Math.abs(zoom - zoomT) < 0.002 * zoomT) zoom = zoomT;
      clampPan();
      moving = true;
    }
    if (tween) {
      const u = Math.min(1, (ts - tween.t0) / tween.ms);
      const e = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
      const [a, b] = tween.f(e);
      rot = [a, b, 0];
      if (u >= 1) tween = null;
    } else if (!drag) {
      if (Math.abs(vel) > 0.0005) { rot[0] += vel * dtm; vel *= 0.93; }
      else if (!reduce && !flat && !hovering && ts - lastI > 5000) { rot[0] += (0.003 * dtm) / zoom; moving = true; }
    }
    if (playing) {
      day = Math.min(D, day + dtm * 0.0075);
      sl.value = day.toFixed(2);
      rank();
      if (day >= D) stop();
    }
    spawn(dtm);
    drift(dtm);
    readout(dtm);
    const settling = shown !== val(sel, day);
    // Idle auto-rotation is slow, so 30 fps is enough and halves the cost on phones.
    const idleOnly = !playing && !drag && !tween && zoom === zoomT && Math.abs(vel) <= 0.0005 && !dirty && !settling;
    if ((moving || dirty || settling) && (!idleOnly || ts - lastDraw >= 30)) {
      frame();
      lastDraw = ts;
    }
    dirty = false;
    if (active() && (moving || settling || !reduce)) raf = requestAnimationFrame(loop);
    else { running = false; lastT = 0; }
  }
  function wake() {
    if (running || !active()) return;
    running = true;
    lastT = 0;
    raf = requestAnimationFrame(loop);
  }
  new IntersectionObserver((es) => {
    onScreen = es[0].isIntersecting;
    if (onScreen) wake();
    else cancelAnimationFrame(raf), (running = false);
  }).observe(stage);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) cancelAnimationFrame(raf), (running = false);
    else wake();
  });
  new ResizeObserver(() => { size(); wake(); }).observe(stage);

  size();
  for (let w = 0; w < 6000 && MAX_P; w += 16) { spawn(16); drift(16); }
  select(sel, false);
  shown = val(sel, day);
  sl.value = String(day);
  rank();
  wake();

  return {
    select(id, fly) {
      const i = rows.findIndex((r) => r[R.id] === id);
      if (i >= 0 && i !== sel) select(i, fly);
      else if (i >= 0 && fly) select(i, true);
      wake();
    },
  };
}
