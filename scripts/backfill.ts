// One-off, resumable backfill of daily mean PM2.5 since Oct 1 into data/history.csv.
//
//   node scripts/backfill.ts                     # all cities, Oct 1 → yesterday
//   node scripts/backfill.ts --limit 20          # first 20 cities (largest first)
//   node scripts/backfill.ts --cities delhi,london --from 2026-11-01
//
// Safe to stop and rerun: cities whose days are already in history.csv are skipped,
// and progress is saved after every batch. Throttled to stay under the free tier.
import { parseArgs } from 'node:util';
import { fetchBatch, dailyMeans, localDate, chunk, COMPLETE_HOURS, weightFor, FatalApiError } from './lib/openmeteo.ts';
import { loadCities, loadHistory, saveHistory, setDay, seasonStart, addDays, dateRange } from './lib/history.ts';

const { values: o } = parseArgs({
  options: {
    limit: { type: 'string' },
    cities: { type: 'string' },
    from: { type: 'string' },
    to: { type: 'string' },
    batch: { type: 'string', default: '25' },
  },
});

const nowSec = Math.floor(Date.now() / 1000);
const todayUtc = new Date().toISOString().slice(0, 10);
const from = o.from ?? seasonStart(todayUtc);
const to = o.to ?? addDays(todayUtc, -1);

let cities = loadCities();
if (o.cities) {
  const want = new Set(o.cities.split(','));
  cities = cities.filter((c) => want.has(c.id));
}
if (o.limit) cities = cities.slice(0, +o.limit);

const hist = loadHistory();
const days = dateRange(from, to);
// A city is done when every day in range that has already ended locally is in history.
const ended = (d: string, tz: string) => d < localDate(nowSec, tz);
const todo = cities.filter((c) => days.some((d) => ended(d, c.timezone) && !hist.get(d)?.has(c.id)));

const batches = chunk(todo, +o.batch!);
const est = Math.round(weightFor(todo.length, days.length));
console.log(
  `Backfill ${from} → ${to}: ${todo.length}/${cities.length} cities to fetch in ${batches.length} batches (~${est} API calls)`,
);

let n = 0;
let failed = 0;
for (const b of batches) {
  n++;
  try {
    const series = await fetchBatch(b, { start: from, end: to });
    let rows = 0;
    b.forEach((c, i) => {
      for (const [d, m] of dailyMeans(series[i], c.timezone)) {
        if (d < from || d > to || !ended(d, c.timezone) || m.hours < COMPLETE_HOURS) continue;
        setDay(hist, d, c.id, m.mean);
        rows++;
      }
    });
    saveHistory(hist, loadCities());
    console.log(`[${n}/${batches.length}] ${b[0].name} … ${b.at(-1)!.name}: ${rows} rows`);
  } catch (e) {
    failed++;
    console.error(`[${n}/${batches.length}] failed: ${(e as Error).message}`);
    if (e instanceof FatalApiError) break;
  }
}
console.log(failed ? `Done with ${failed} failed batch(es); rerun to resume.` : 'Done.');
process.exitCode = failed ? 1 : 0;
