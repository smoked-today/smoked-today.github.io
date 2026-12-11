import { live, type CityData, type Summary } from './data.ts';
import { t, nf1, ago, fmtDate } from './i18n/index.ts';

const $ = (id: string) => document.getElementById(id)!;
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

let city: CityData | null = null;
let raf = 0;
let timer = 0;

/** The value the hero currently shows (used by sharing). */
export const heroState = { city: null as CityData | null, value: 0, isLive: false, yesterday: null as number | null };

function show(v: number, live = true) {
  if (!live) {
    $('num-main').textContent = Math.max(0, v).toFixed(1);
    $('num-tail').textContent = '';
  } else {
    const s = Math.max(0, v).toFixed(3);
    $('num-main').textContent = s.slice(0, -1);
    $('num-tail').textContent = s.slice(-1); // the live-ticking digit
  }
  $('num').setAttribute('aria-label', nf1.format(v));
}

const easeOut = (u: number) => 1 - Math.pow(1 - u, 4);
const addDays = (iso: string, n: number) => new Date(Date.parse(iso + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const todayIn = (tz: string) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date());

export function renderHero(c: CityData, summary: Summary | null) {
  city = c;
  cancelAnimationFrame(raf);
  clearInterval(timer);
  $('city').textContent = c.name;
  document.title = `${c.name}: ${t('page_title')}`;

  const L = live(c);
  const updatedAt = summary?.updated || c.fetched;
  $('updated').textContent = updatedAt ? t('updated_ago', { ago: ago(updatedAt) }) : '';
  const st = $('stale');
  st.hidden = true;
  heroState.city = c;
  heroState.isLive = !!L;

  if (!L) {
    // No hourly data covers now (data several days old): the big number is the latest full day.
    const last = c.lastDate;
    const i = last ? Math.round((Date.parse(last) - Date.parse(c.last30From)) / 864e5) : -1;
    const v = (i >= 0 ? c.last30[i] : null) ?? c.yesterday ?? 0;
    const isYday = last === addDays(todayIn(c.tz), -1);
    heroState.value = v;
    heroState.yesterday = isYday ? v : null;
    $('yday').innerHTML = '&nbsp;';
    $('lbl-sub').textContent = t('hero_label_yday_sub');
    if (!isYday && updatedAt) {
      st.textContent = t('no_live', { ago: ago(updatedAt) });
      st.hidden = false;
    }
    const lbl = isYday ? t('hero_label_yday', {}, v) : t('hero_label_on', { date: last ? fmtDate(last) : '' }, v);
    countUp(v, () => show(v, false), lbl, false);
    return;
  }

  // Data a day or so old: "today" comes from the older run's forecast, and yesterday from its hours.
  const y = L.dayIndex >= 1 ? L.prevDay : c.yesterday;
  heroState.yesterday = y;
  // Set now, not on the first tick: the share image may be drawn before the count-up ends
  // (rAF is paused in background tabs while timers still fire).
  heroState.value = L.sofar;
  if (L.dayIndex >= 1 && updatedAt) {
    st.textContent = t('stale_warning', { ago: ago(updatedAt) });
    st.hidden = false;
  }
  $('yday').innerHTML =
    y == null ? '&nbsp;' : t('hero_yesterday', { n: `<b>${nf1.format(y)}</b>`, cig: t('cig', {}, y) }, y);

  $('lbl-sub').textContent = t('hero_label_sub');
  const tick = () => {
    const l = live(c);
    if (!l || city !== c) return;
    heroState.value = l.sofar;
    $('lbl').textContent = t('hero_label', {}, l.sofar);
    show(l.sofar);
  };
  countUp(L.sofar, () => {
    tick();
    timer = window.setInterval(tick, 1000);
  });
}

function countUp(target: number, done: () => void, label = t('hero_label', {}, target), isLive = true) {
  $('lbl').textContent = label;
  if (reduce) return done();
  const t0 = performance.now();
  const ms = 1500;
  const step = (ts: number) => {
    const u = Math.min(1, (ts - t0) / ms);
    show(target * easeOut(u), isLive);
    if (u < 1) raf = requestAnimationFrame(step);
    else done();
  };
  raf = requestAnimationFrame(step);
}

document.addEventListener('visibilitychange', () => {
  // Re-render on return so the number and "updated" time catch up immediately.
  if (!document.hidden && city) {
    const l = live(city);
    if (l) show(l.sofar);
  }
});
