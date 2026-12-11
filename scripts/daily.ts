// Daily data job: fetch recent + forecast hourly PM2.5 for every city.
//  - Writes complete past local days into data/history.csv (yesterday, plus a
//    couple of earlier days so one missed run heals itself; same API cost).
//  - Writes .cache/latest.json: today's and tomorrow's hourly values per city,
//    which scripts/generate.ts turns into the live counter data.
// Failed batches keep the previous values (from .cache/latest.json, restored by
// the workflow cache), so a bad run never breaks the site.
//
//   node scripts/daily.ts [--limit 20] [--cities delhi,london]
import { parseArgs } from 'node:util';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fetchBatch, dailyMeans, localDate, chunk, COMPLETE_HOURS, FatalApiError } from './lib/openmeteo.ts';
import { loadCities, loadHistory, saveHistory, setDay } from './lib/history.ts';
import type { Latest } from './lib/latest.ts';
import { LATEST } from './lib/latest.ts';

const { values: o } = parseArgs({
  options: { limit: { type: 'string' }, cities: { type: 'string' }, batch: { type: 'string', default: '100' } },
});

const allCities = loadCities();
let cities = allCities;
if (o.cities) {
  const want = new Set(o.cities.split(','));
  cities = cities.filter((c) => want.has(c.id));
}
if (o.limit) cities = cities.slice(0, +o.limit);

const nowSec = Math.floor(Date.now() / 1000);
const hist = loadHistory();
const latest: Latest = existsSync(LATEST)
  ? JSON.parse(readFileSync(LATEST, 'utf8'))
  : { fetchedAt: 0, cities: {} };

const batches = chunk(cities, +o.batch!);
let ok = 0;
let failed = 0;
let rows = 0;
for (const [n, b] of batches.entries()) {
  try {
    const series = await fetchBatch(b, { pastDays: 3, forecastDays: 2 });
    b.forEach((c, i) => {
      const s = series[i];
      const today = localDate(nowSec, c.timezone);
      for (const [d, m] of dailyMeans(s, c.timezone)) {
        if (d >= today || m.hours < COMPLETE_HOURS) continue;
        setDay(hist, d, c.id, m.mean);
        rows++;
      }
      // Keep hours from local midnight today onwards (today + tomorrow).
      const start = s.time.findIndex((t) => localDate(t, c.timezone) === today);
      if (start < 0) return;
      latest.cities[c.id] = {
        t0: s.time[start],
        pm: s.pm.slice(start).map((v) => (v == null ? null : Math.round(v * 10) / 10)),
        at: nowSec,
      };
    });
    ok += b.length;
    console.log(`[${n + 1}/${batches.length}] ok (${b.length} cities)`);
  } catch (e) {
    failed += b.length;
    console.error(`[${n + 1}/${batches.length}] failed: ${(e as Error).message}`);
    if (e instanceof FatalApiError) break;
  }
}

if (ok) {
  latest.fetchedAt = nowSec;
  saveHistory(hist, allCities);
  mkdirSync(new URL('.', LATEST), { recursive: true });
  writeFileSync(LATEST, JSON.stringify(latest));
}
console.log(`Fetched ${ok} cities, ${failed} failed, ${rows} history rows written/updated.`);
// Non-zero only if nothing at all came back; the workflow deploys regardless.
process.exitCode = ok ? 0 : 1;
