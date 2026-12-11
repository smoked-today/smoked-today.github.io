// Sharing: a 1080×1350 JPEG of the live number drawn on <canvas>, shared as a file via the
// Web Share API (straight into WhatsApp on phones), with download + copy-link fallback,
// plus WhatsApp / X text links.
//
// The image is rendered ahead of time (idle, refreshed every minute) because Safari only allows
// navigator.share() directly inside the click, not after slow async work.
import { BASE } from './data.ts';
import { heroState } from './hero.ts';
import { t, nf1, lang } from './i18n/index.ts';

const $ = (id: string) => document.getElementById(id)!;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const W = 1080;
const H = 1350;
const DISPLAY = '"Big Shoulders Display", "Arial Narrow", sans-serif';
const SANS = '"Public Sans", system-ui, sans-serif';

let blob: Blob | null = null;
let blobFor = '';
let previewUrl = '';
let refreshTimer = 0;

const link = (id: string) => `${location.origin}${BASE}${id}`;

function shareText() {
  const c = heroState.city!;
  if (heroState.isLive) return t('share_text', { n: nf1.format(heroState.value), city: c.name });
  return t('share_text_yday', { n: nf1.format(heroState.value), city: c.name });
}

// ---------- the image ----------
function cig(g: CanvasRenderingContext2D, x: number, y: number, w: number, burn: number) {
  const h = Math.round(w / 5.5);
  const filt = Math.round(w * 0.22);
  const len = w - filt - 12;
  const left = Math.round(len * (1 - burn));
  g.fillStyle = '#d9a066';
  g.fillRect(x, y, filt, h);
  g.fillStyle = '#eae4da';
  g.fillRect(x + filt, y, left, h);
  g.fillStyle = '#8a8178';
  g.fillRect(x + filt + left, y, 5, h);
  g.save();
  g.shadowColor = 'rgba(255,106,43,.9)';
  g.shadowBlur = 18;
  g.fillStyle = '#ff6a2b';
  g.fillRect(x + filt + left + 5, y, 7, h);
  g.restore();
}

function fit(g: CanvasRenderingContext2D, text: string, font: (px: number) => string, px: number, maxW: number) {
  g.font = font(px);
  while (g.measureText(text).width > maxW && px > 20) g.font = font((px -= 4));
  return px;
}

export async function drawShareImage(): Promise<HTMLCanvasElement | null> {
  const c = heroState.city;
  if (!c) return null;
  await Promise.all([
    document.fonts.load(`800 100px ${DISPLAY}`),
    document.fonts.load(`400 40px ${SANS}`),
    document.fonts.load(`600 40px ${SANS}`),
  ]).catch(() => {});
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const g = cv.getContext('2d')!;
  const v = heroState.value;
  const P = 84;

  // Night background, ember glow behind the number, faint stars.
  g.fillStyle = '#05070c';
  g.fillRect(0, 0, W, H);
  let gr = g.createRadialGradient(W * 0.36, H * 0.46, 0, W * 0.36, H * 0.46, W * 0.75);
  gr.addColorStop(0, 'rgba(255,106,43,.26)');
  gr.addColorStop(0.55, 'rgba(255,106,43,.06)');
  gr.addColorStop(1, 'rgba(255,106,43,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, W, H);
  let s = 7;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 140; i++) {
    g.globalAlpha = 0.1 + rnd() * 0.35;
    g.fillStyle = rnd() < 0.15 ? '#ffd9b0' : '#cfe0f5';
    g.beginPath();
    g.arc(rnd() * W, rnd() * H, 0.6 + rnd() * 1.3, 0, 7);
    g.fill();
  }
  g.globalAlpha = 1;

  g.textBaseline = 'alphabetic';
  // Brand
  g.font = `800 52px ${DISPLAY}`;
  g.fillStyle = '#e9edf2';
  g.fillText('Smoked', P, P + 40);
  const bw = g.measureText('Smoked ').width;
  g.fillStyle = '#8f99a8';
  g.fillText('Today', P + bw, P + 40);

  // City
  fit(g, c.name, (px) => `800 ${px}px ${DISPLAY}`, 136, W - 2 * P);
  g.fillStyle = '#e9edf2';
  g.fillText(c.name, P, 330);

  // The number
  const num = heroState.isLive ? v.toFixed(2) : nf1.format(v);
  const numPx = fit(g, num, (px) => `800 ${px}px ${DISPLAY}`, 430, W - 2 * P);
  g.save();
  g.shadowColor = 'rgba(255,106,43,.45)';
  g.shadowBlur = 60;
  g.fillStyle = '#ff6a2b';
  g.fillText(num, P - 8, 330 + numPx * 0.86);
  g.restore();
  let y = 330 + numPx * 0.86 + 86;

  // Label
  g.font = `600 58px ${SANS}`;
  g.fillStyle = '#e9edf2';
  g.fillText(heroState.isLive ? t('hero_label', {}, v) : t('hero_label_yday', {}, v), P, y);
  y += 58;
  g.font = `400 40px ${SANS}`;
  g.fillStyle = '#8f99a8';
  const when = new Date().toLocaleTimeString(lang, { hour: 'numeric', minute: '2-digit', timeZone: c.tz });
  g.fillText(heroState.isLive ? `${t('hero_label_yday_sub')} · ${when}` : t('hero_label_yday_sub'), P, y);

  // Cigarettes, each drawn as the amount smoked: whole ones, then a short one for the fraction (max 10).
  y += 76;
  const n = Math.min(10, v);
  const full = Math.floor(n);
  const pieces: number[] = Array(full).fill(0); // burn 0 = whole cigarette
  if (n - full >= 0.05 || !pieces.length) pieces.push(1 - Math.max(0.05, n - full));
  const cw = 168;
  pieces.forEach((burn, i) => cig(g, P + (i % 5) * (cw + 22), y + Math.floor(i / 5) * 62, cw, burn));
  if (v > 10) {
    g.font = `600 34px ${SANS}`;
    g.fillStyle = '#8f99a8';
    g.fillText(`+${Math.round(v - 10)}`, P + 5 * (cw + 22) - 10, y + 100);
  }

  // Yesterday + footer
  const fy = H - P;
  if (heroState.isLive && heroState.yesterday != null) {
    // "Yesterday: 2.3 cigarettes", with the number in the display face.
    const yv = heroState.yesterday;
    let x = P;
    const part = (text: string, font: string, color: string) => {
      g.font = font;
      g.fillStyle = color;
      g.fillText(text, x, fy - 120);
      x += g.measureText(text + ' ').width;
    };
    part(t('share_yday_label'), `400 40px ${SANS}`, '#e9edf2');
    part(nf1.format(yv), `800 64px ${DISPLAY}`, '#ffd9b0');
    part(t('cig', {}, yv), `400 40px ${SANS}`, '#e9edf2');
  }
  g.fillStyle = 'rgba(233,237,242,.14)';
  g.fillRect(P, fy - 72, W - 2 * P, 2);
  g.font = `600 34px ${SANS}`;
  g.fillStyle = '#ffd9b0';
  g.fillText(`${location.host}${BASE}${c.id}`.replace(/\/$/, ''), P, fy);
  g.font = `400 26px ${SANS}`;
  g.fillStyle = '#8f99a8';
  g.textAlign = 'right';
  g.fillText(t('share_footer'), W - P, fy);
  g.textAlign = 'left';
  return cv;
}

async function refresh() {
  const c = heroState.city;
  if (!c) return;
  const cv = await drawShareImage();
  if (!cv) return;
  const b = await new Promise<Blob | null>((res) => cv.toBlob(res, 'image/jpeg', 0.9));
  if (!b) return;
  blob = b;
  blobFor = c.id;
  const img = document.getElementById('share-preview') as HTMLImageElement | null;
  if (img && matchMedia('(min-width: 1000px)').matches) {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = URL.createObjectURL(b);
    img.src = previewUrl;
    img.alt = t('share_image_alt', { city: c.name, n: nf1.format(heroState.value) });
    img.hidden = false;
  }
}

/** Call whenever the hero shows a new city; re-renders the image now and every minute. */
export function scheduleShare() {
  clearInterval(refreshTimer);
  blob = null;
  const run = () => {
    const idle = (window as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => void }).requestIdleCallback;
    if (idle) idle(() => void refresh(), { timeout: 2000 });
    else setTimeout(refresh, 300);
  };
  // Let the count-up finish so the image has the real number.
  setTimeout(run, 1700);
  refreshTimer = window.setInterval(() => !document.hidden && run(), 60_000);
}

let toastTimer = 0;
function toast(msg: string) {
  const el = $('share-toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (el.hidden = true), 2600);
}

async function copyLink(url: string) {
  try {
    await navigator.clipboard.writeText(url);
    return true;
  } catch {
    return false;
  }
}

function download(b: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(b);
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

export function initShare() {
  const box = $('share');
  box.innerHTML = `
<button class="sh-main" id="sh-img" type="button"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 7.5 7.5l1.4 1.4L11 6.8V15h2V6.8l2.1 2.1 1.4-1.4L12 3ZM5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6h-2v6H7v-6H5Z"/></svg>${esc(t('share_button'))}</button>
<a class="sh-btn sh-wa" id="sh-wa" target="_blank" rel="noopener"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2c-1.5 0-3-.4-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.3-.4.2-.4.7-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2c0 1.3.9 2.5 1 2.7.2.2 1.8 2.8 4.4 3.9 1.6.7 2.3.8 3.1.6.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.2-1.2-.1-.2-.3-.2-.5-.3Z"/></svg>${esc(t('share_whatsapp'))}</a>
<a class="sh-btn" id="sh-x" target="_blank" rel="noopener"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M17.8 3h3.1l-6.8 7.7L22 21h-6.2l-4.9-6.4L5.3 21H2.2l7.2-8.3L1.8 3h6.4l4.4 5.8L17.8 3Zm-1.1 16.2h1.7L7.3 4.7H5.5l11.2 14.5Z"/></svg>${esc(t('share_x'))}</a>
<button class="sh-btn" id="sh-copy" type="button"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10.6 13.4a1 1 0 0 1 0-1.4l3.5-3.5a1 1 0 1 1 1.4 1.4L12 13.4a1 1 0 0 1-1.4 0ZM8.5 18.4a3.5 3.5 0 0 1-2.5-6l2.1-2.1 1.4 1.4-2.1 2.1a1.5 1.5 0 0 0 2.1 2.1l2.1-2.1 1.4 1.4-2.1 2.1a3.5 3.5 0 0 1-2.4 1Zm6.8-4.7-1.4-1.4 2.1-2.1a1.5 1.5 0 0 0-2.1-2.1l-2.1 2.1-1.4-1.4 2.1-2.1a3.5 3.5 0 0 1 5 5l-2.2 2Z"/></svg>${esc(t('share_copy'))}</button>
<p class="sh-toast" id="share-toast" role="status" hidden></p>`;
  box.hidden = false;

  // Text links are refreshed right before they're followed, so they carry the current number.
  const wa = $('sh-wa') as HTMLAnchorElement;
  const x = $('sh-x') as HTMLAnchorElement;
  const setLinks = () => {
    const c = heroState.city;
    if (!c) return;
    const url = link(c.id);
    const text = shareText();
    wa.href = `https://wa.me/?text=${encodeURIComponent(`${text} ${url}`)}`;
    x.href = `https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`;
  };
  for (const a of [wa, x]) {
    a.addEventListener('pointerdown', setLinks);
    a.addEventListener('focus', setLinks);
    a.addEventListener('click', setLinks);
  }

  $('sh-copy').addEventListener('click', async () => {
    const c = heroState.city;
    if (c) toast((await copyLink(link(c.id))) ? t('share_copied') : link(c.id));
  });

  $('sh-img').addEventListener('click', async () => {
    const c = heroState.city;
    if (!c) return;
    const url = link(c.id);
    const text = `${shareText()} ${url}`;
    let b = blob && blobFor === c.id ? blob : null;
    const name = `smoked-today-${c.id}.jpg`;
    if (b) {
      const file = new File([b], name, { type: 'image/jpeg' });
      if (navigator.canShare?.({ files: [file] })) {
        try {
          // No `url` field: some targets (WhatsApp on Android) drop the image when one is given.
          await navigator.share({ files: [file], text });
          return;
        } catch (e) {
          if ((e as DOMException).name === 'AbortError') return;
          // NotAllowedError etc. → fall through to download.
        }
      }
    } else {
      // Not rendered yet (first seconds after load): render now; this click downloads.
      const cv = await drawShareImage();
      b = cv ? await new Promise<Blob | null>((res) => cv.toBlob(res, 'image/jpeg', 0.9)) : null;
    }
    if (!b) return;
    download(b, name);
    const copied = await copyLink(url);
    toast(copied ? t('share_done') : t('share_downloaded'));
  });
}
