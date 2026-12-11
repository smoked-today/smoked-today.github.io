import './styles.css';
import { BASE, R, loadCity, loadSummary, nearest, type Summary } from './data.ts';
import { renderHero } from './hero.ts';
import { renderTrend } from './trend.ts';
import { initSearch, setProminent } from './search.ts';
import { initBoard, setBoardSelected, setBoardDay } from './board.ts';
import type { GlobeApi } from './globe/globe.ts';
import { t } from './i18n/index.ts';
import { initShare, scheduleShare } from './share.ts';

const DEFAULT_CITY = 'delhi';
const STORE = 'st-city';
const $ = (id: string) => document.getElementById(id)!;

let summary: Summary | null = null;
let shownId = '';
let globe: GlobeApi | null = null;
let pendingSelect: string | null = null;

/** City from the URL: pre-rendered city pages carry <meta name="st-city">; in dev, use the path. */
function routeCity(): string | null {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="st-city"]')?.content;
  if (meta) return meta;
  const p = location.pathname.slice(BASE.length).replace(/\.html$|\/+$/g, '');
  return p && !p.includes('/') && p !== 'index' ? decodeURIComponent(p) : null;
}

async function show(id: string) {
  if (id === shownId) return;
  shownId = id;
  try {
    const c = await loadCity(id);
    if (shownId !== id) return;
    renderHero(c, summary);
    renderTrend(c);
    scheduleShare();
    globe?.select(id, true);
    heroReady();
  } catch {
    if (id !== DEFAULT_CITY) {
      shownId = '';
      return show(DEFAULT_CITY);
    }
  }
}

/** User picked a city (search, location, leaderboard link): give it its own URL. */
function pick(id: string, how: 'search' | 'location') {
  try {
    localStorage.setItem(STORE, id);
  } catch {}
  history.pushState({ id }, '', `${BASE}${id}`);
  setLoc(how === 'location' ? 'near' : null);
  setProminent(null);
  show(id);
  if (how === 'search') $('hero').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function setLoc(state: 'locating' | 'near' | 'denied' | null) {
  const el = $('loc');
  if (state === 'locating') el.textContent = t('locating');
  else if (state === 'near') {
    el.innerHTML = `${t('located_near')} · <button type="button">${t('change_city')}</button>`;
    el.querySelector('button')!.onclick = () => ($('q') as HTMLInputElement).focus();
  } else if (state === 'denied') el.textContent = t('loc_default');
  else el.innerHTML = '&nbsp;';
}

function locate(explicit: boolean) {
  if (!('geolocation' in navigator)) return denied();
  setLoc('locating');
  navigator.geolocation.getCurrentPosition(
    async (pos) => {
      const s = summary ?? (await loadSummary());
      const r = nearest(s.rows, pos.coords.latitude, pos.coords.longitude);
      if (explicit) pick(r[R.id], 'location');
      else {
        try {
          localStorage.setItem(STORE, r[R.id]);
        } catch {}
        setLoc('near');
        show(r[R.id]);
      }
    },
    () => denied(),
    { enableHighAccuracy: false, timeout: 10_000, maximumAge: 6 * 3600_000 },
  );
}

function denied() {
  setLoc('denied');
  setProminent(t('loc_denied'));
}

// ---------- boot ----------
const routed = routeCity();
let saved: string | null = null;
try {
  saved = localStorage.getItem(STORE);
} catch {}

if (routed) show(routed);
else if (saved) show(saved);
else {
  show(DEFAULT_CITY); // paint Delhi immediately; switch when location arrives
  locate(false);
}

loadSummary()
  .then((s) => {
    summary = s;
    initSearch(() => summary, (id) => pick(id, 'search'));
    initBoard(s, (id) => {
      setBoardSelected(id);
      if (globe) globe.select(id, true);
      else pendingSelect = id;
      $('globe-section').scrollIntoView({ behavior: 'smooth', block: 'start' });
      loadGlobe();
    });
    heroReady();
  })
  .catch(() => {});

$('locate').addEventListener('click', () => locate(true));
initShare();

addEventListener('popstate', () => {
  const id = routeCity() ?? saved ?? DEFAULT_CITY;
  show(id);
});

// ---------- globe: own lazy chunk, loaded after the hero number has rendered ----------
let heroShown = false;
let globeLoading = false;
function heroReady() {
  if (heroShown || !summary || !shownId) return;
  heroShown = true;
  const stage = $('globe-stage');
  const io = new IntersectionObserver(
    (es) => {
      if (es.some((e) => e.isIntersecting)) {
        io.disconnect();
        loadGlobe();
      }
    },
    { rootMargin: '400px 0px' },
  );
  io.observe(stage);
  // Also warm it up when the browser is idle, so it's ready by the time people scroll.
  const idle = (window as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => void }).requestIdleCallback;
  if (idle) idle(() => loadGlobe(), { timeout: 4000 });
  else setTimeout(loadGlobe, 2500);
}
async function loadGlobe() {
  if (globeLoading || !summary || !heroShown) return;
  globeLoading = true;
  const s = summary;
  try {
    const { mountGlobe } = await import('./globe/globe.ts');
    globe = await mountGlobe($('globe-stage'), {
      summary: s,
      cityId: pendingSelect ?? shownId,
      onDay: (iso, values, isToday) => setBoardDay(iso, values, isToday),
      onSelect: (id) => setBoardSelected(id),
    });
    pendingSelect = null;
  } catch (e) {
    globeLoading = false;
    $('globe-stage').querySelector('.globe-wait')?.remove();
    console.warn('Globe failed to load', e);
  }
}
