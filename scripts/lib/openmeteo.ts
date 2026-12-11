// Open-Meteo Air Quality client: batched multi-location requests, a call-weight
// budget that stays under the free-tier limits, and retry with backoff.
//
// Call weighting (open-meteo.com/en/pricing): a location counts as one call, more
// once it spans >2 weeks (4 weeks = 3 calls) or >10 variables. We estimate weight
// as locations × max(1, days/14 × 1.5) and keep well below 600/min and 5,000/hour.
import type { City } from './types.ts';

const KEY = process.env.OPEN_METEO_API_KEY?.trim() || '';
const HOST =
  process.env.OPEN_METEO_HOST ||
  (KEY ? 'https://customer-air-quality-api.open-meteo.com' : 'https://air-quality-api.open-meteo.com');

export interface Series {
  time: number[]; // unix seconds (UTC), hourly
  pm: (number | null)[]; // PM2.5 µg/m³
}

export interface Budget {
  perMinute: number;
  perHour: number;
}
const DEFAULT_BUDGET: Budget = KEY ? { perMinute: 2000, perHour: 60000 } : { perMinute: 450, perHour: 4200 };

const log: [number, number][] = []; // [timestamp ms, weight]
let lastLog = 0;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function reserve(weight: number, b: Budget) {
  for (;;) {
    const now = Date.now();
    while (log.length && now - log[0][0] > 3_600_000) log.shift();
    const inHour = log.reduce((s, [, w]) => s + w, 0);
    const inMin = log.filter(([t]) => now - t < 60_000).reduce((s, [, w]) => s + w, 0);
    if (inMin + weight <= b.perMinute && inHour + weight <= b.perHour) {
      log.push([now, weight]);
      return;
    }
    const wait = inHour + weight > b.perHour ? Math.min(60_000, 3_600_000 - (now - log[0][0]) + 1000) : 5_000;
    if (wait >= 30_000 && now - lastLog > 300_000 && (lastLog = now))
      console.log(`  budget: ${Math.round(inHour)} calls in the last hour, waiting ${Math.round(wait / 1000)} s`);
    await sleep(wait);
  }
}

export function weightFor(locations: number, days: number) {
  return locations * Math.max(1, (days / 14) * 1.5);
}

export class FatalApiError extends Error {}

/**
 * Fetch hourly PM2.5 for a batch of cities. `range` is either
 * { pastDays, forecastDays } or { start, end } (YYYY-MM-DD, interpreted in each city's timezone).
 */
export async function fetchBatch(
  cities: City[],
  range: { pastDays: number; forecastDays: number } | { start: string; end: string },
  budget: Budget = DEFAULT_BUDGET,
): Promise<Series[]> {
  const q = new URLSearchParams({
    latitude: cities.map((c) => c.lat).join(','),
    longitude: cities.map((c) => c.lon).join(','),
    timezone: cities.map((c) => c.timezone).join(','),
    hourly: 'pm2_5',
    timeformat: 'unixtime',
    cell_selection: 'nearest',
  });
  let days: number;
  if ('start' in range) {
    q.set('start_date', range.start);
    q.set('end_date', range.end);
    days = (Date.parse(range.end) - Date.parse(range.start)) / 86_400_000 + 1;
  } else {
    q.set('past_days', String(range.pastDays));
    q.set('forecast_days', String(range.forecastDays));
    days = range.pastDays + range.forecastDays;
  }
  if (KEY) q.set('apikey', KEY);
  const url = `${HOST}/v1/air-quality?${q}`;
  const weight = weightFor(cities.length, days);

  for (let attempt = 0; ; attempt++) {
    await reserve(weight, budget);
    let status = 0;
    let reason = '';
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(60_000), headers: { 'user-agent': 'smoked-today-data-job' } });
      status = res.status;
      const body = await res.text();
      if (res.ok) {
        const json = JSON.parse(body);
        const list = Array.isArray(json) ? json : [json];
        if (list.length !== cities.length) throw new Error(`expected ${cities.length} locations, got ${list.length}`);
        return list.map((l: { hourly: { time: number[]; pm2_5: (number | null)[] } }) => ({
          time: l.hourly.time,
          pm: l.hourly.pm2_5,
        }));
      }
      try {
        reason = JSON.parse(body).reason ?? body.slice(0, 200);
      } catch {
        reason = body.slice(0, 200);
      }
      if (status === 400) throw new FatalApiError(`400 Bad Request: ${reason}`);
      if (status === 429 && /daily/i.test(reason)) throw new FatalApiError(`Daily limit hit: ${reason}`);
    } catch (e) {
      if (e instanceof FatalApiError) throw e;
      if (!status) reason = (e as Error).message;
    }
    if (attempt >= 6) throw new Error(`Giving up after ${attempt + 1} attempts (HTTP ${status}): ${reason}`);
    // 429s usually mean a shared runner IP spent the minute/hour budget: wait it out.
    let wait = Math.min(120_000, 2000 * 2 ** attempt) * (0.75 + Math.random() * 0.5);
    if (status === 429) wait = /hour/i.test(reason) ? 10 * 60_000 : 65_000;
    console.warn(`  HTTP ${status || 'error'} (${reason}); retry ${attempt + 1} in ${Math.round(wait / 1000)} s`);
    await sleep(wait);
  }
}

// ---------- local-day helpers ----------

const fmts = new Map<string, Intl.DateTimeFormat>();
/** YYYY-MM-DD of a unix time in a timezone (DST-correct). */
export function localDate(unix: number, tz: string): string {
  let f = fmts.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' });
    fmts.set(tz, f);
  }
  return f.format(unix * 1000);
}

/** Per local date: mean PM2.5 and number of valid hours. */
export function dailyMeans(s: Series, tz: string): Map<string, { mean: number; hours: number; slots: number }> {
  const acc = new Map<string, { sum: number; hours: number; slots: number }>();
  for (let i = 0; i < s.time.length; i++) {
    const d = localDate(s.time[i], tz);
    let a = acc.get(d);
    if (!a) acc.set(d, (a = { sum: 0, hours: 0, slots: 0 }));
    a.slots++;
    const v = s.pm[i];
    if (v != null && Number.isFinite(v)) {
      a.sum += v;
      a.hours++;
    }
  }
  const out = new Map<string, { mean: number; hours: number; slots: number }>();
  for (const [d, a] of acc) out.set(d, { mean: a.hours ? a.sum / a.hours : NaN, hours: a.hours, slots: a.slots });
  return out;
}

/** A local day is usable once we have at least 20 of its (23–25) hours. */
export const COMPLETE_HOURS = 20;

export function chunk<T>(a: T[], n: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < a.length; i += n) out.push(a.slice(i, i + n));
  return out;
}
