export const BASE = import.meta.env.BASE_URL; // always ends with '/'
export const CIG_UGM3 = 22;

export interface Summary {
  updated: number;
  built: number;
  seasonFrom: string;
  seasonDays: number;
  lastDate: string;
  countries: Record<string, string>;
  rows: Row[];
}
/** [id, name, region, cc, lat, lon, yesterday cigs, today estimate cigs, season total] */
export type Row = [string, string, string, string, number, number, number | null, number | null, number];
export const R = { id: 0, name: 1, region: 2, cc: 3, lat: 4, lon: 5, y: 6, t: 7, s: 8 } as const;

export interface CityData {
  id: string;
  name: string;
  region: string;
  country: string;
  tz: string;
  t0: number;
  pm: (number | null)[];
  fetched: number;
  yesterday: number | null;
  yesterdayDate: string;
  last30From: string;
  last30: (number | null)[];
  seasonFrom: string;
  seasonTotal: number;
  seasonDays: number;
  lastDate: string | null;
}

const cache = new Map<string, Promise<unknown>>();
function getJson<T>(path: string): Promise<T> {
  let p = cache.get(path);
  if (!p) {
    p = fetch(BASE + path).then((r) => {
      if (!r.ok) throw new Error(`${r.status} ${path}`);
      return r.json();
    });
    p.catch(() => cache.delete(path));
    cache.set(path, p);
  }
  return p as Promise<T>;
}
export const loadSummary = () => getJson<Summary>('data/summary.json');
export const loadCity = (id: string) => getJson<CityData>(`data/city/${id}.json`);

// ---------- geography ----------
export function distKm(lat1: number, lon1: number, lat2: number, lon2: number) {
  const r = Math.PI / 180;
  const a =
    Math.sin(((lat2 - lat1) * r) / 2) ** 2 +
    Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(((lon2 - lon1) * r) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(a));
}
export function nearest(rows: Row[], lat: number, lon: number): Row {
  let best = rows[0];
  let bd = Infinity;
  for (const r of rows) {
    const d = distKm(lat, lon, r[R.lat], r[R.lon]);
    if (d < bd) [bd, best] = [d, r];
  }
  return best;
}

// ---------- search (no geocoding API: summary rows + common alternate names) ----------
const ALIASES: Record<string, string> = {
  bangalore: 'bengaluru', bombay: 'mumbai', calcutta: 'kolkata', madras: 'chennai', gurgaon: 'gurugram',
  poona: 'pune', baroda: 'vadodara', benares: 'varanasi', banaras: 'varanasi', allahabad: 'prayagraj',
  trivandrum: 'thiruvananthapuram', cochin: 'kochi', mysore: 'mysuru', 'new delhi': 'new-delhi',
  ncr: 'delhi', vizag: 'visakhapatnam', pondicherry: 'puducherry', peking: 'beijing', saigon: 'ho-chi-minh-city',
  'new york city': 'new-york-city', nyc: 'new-york-city', bengalooru: 'bengaluru', simla: 'shimla',
};
const norm = (s: string) =>
  s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

export function search(rows: Row[], q: string, limit = 8): Row[] {
  const n = norm(q);
  if (!n) return [];
  const alias = Object.entries(ALIASES).filter(([k]) => k.startsWith(n)).map(([, v]) => v);
  const scored: [number, number, Row][] = [];
  rows.forEach((r, i) => {
    const name = norm(r[R.name]);
    let s = -1;
    if (alias.includes(r[R.id])) s = 0;
    else if (name === n) s = 0;
    else if (name.startsWith(n)) s = 1;
    else if (name.split(' ').some((w) => w.startsWith(n))) s = 2;
    else if (n.length >= 3 && name.includes(n)) s = 3;
    else if (n.length >= 3 && norm(r[R.region]).startsWith(n)) s = 4;
    if (s < 0) return;
    // Rows come sorted by population; India first within a tier.
    scored.push([s * 10 + (r[R.cc] === 'IN' ? 0 : 1), i, r]);
  });
  return scored.sort((a, b) => a[0] - b[0] || a[1] - b[1]).slice(0, limit).map((x) => x[2]);
}

// ---------- live number ----------
export interface Live {
  /** cigarettes so far today (fractional) */
  sofar: number;
  /** full-day cigarettes for the previous local day, from hourly data, if available */
  prevDay: number | null;
  /** index of the day within `pm` that is "today" (0 normally, 1+ if data is stale) */
  dayIndex: number;
  /** cigarettes per second right now (for the tick rate) */
  rate: number;
}

/**
 * Cigarettes so far today = (sum of today's hourly PM2.5 up to now) / 24 / 22,
 * with the current hour counted in proportion to how much of it has passed.
 * `pm[i]` is the value for the hour starting at t0 + i h. Returns null if there
 * is no hourly data covering now.
 */
export function live(c: CityData, nowMs = Date.now()): Live | null {
  if (!c.t0 || !c.pm.length) return null;
  const hrs = (nowMs / 1000 - c.t0) / 3600;
  if (hrs < 0) return null;
  // Day boundaries every 24 h from t0 (local midnight). DST days are off by an hour at most.
  const dayIndex = Math.floor(hrs / 24);
  const start = dayIndex * 24;
  if (start + 1 > c.pm.length) return null;
  const h = hrs - start; // hours elapsed today
  const full = Math.floor(h);
  let sum = 0;
  let last = 0;
  for (let i = 0; i < full; i++) {
    const v = c.pm[start + i];
    if (v != null) last = v;
    sum += v ?? last;
  }
  const cur = c.pm[start + full] ?? last;
  sum += cur * (h - full);
  let prevDay: number | null = null;
  if (dayIndex >= 1) {
    const prev = c.pm.slice(start - 24, start).filter((v): v is number => v != null);
    if (prev.length >= 20) prevDay = prev.reduce((a, b) => a + b, 0) / prev.length / CIG_UGM3;
  }
  return { sofar: sum / 24 / CIG_UGM3, prevDay, dayIndex, rate: cur / 24 / CIG_UGM3 / 3600 };
}
