// Build-time data generation (deployed, not committed) into public/data/:
//   summary.json      every city: id, name, region, country, lat/lon, yesterday, today estimate, season total
//   city/<id>.json    48 h of hourly PM2.5 from local midnight today, last 30 days, season total
//   season.bin        daily cigarettes per city since Oct 1 (+ today's estimate as the last frame),
//                     1 byte each = round(cigs × 8), 255 = no data. Day-major: [day][city].
// Inputs: data/cities.json, data/history.csv, .cache/latest.json (optional).
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { loadCities, loadHistory, seasonStart, addDays, dateRange, CIG_UGM3 } from './lib/history.ts';
import { localDate } from './lib/openmeteo.ts';
import { LATEST, type Latest } from './lib/latest.ts';

const OUT = new URL('../public/data/', import.meta.url);
const r1 = (x: number) => Math.round(x * 10) / 10;
const r2 = (x: number) => Math.round(x * 100) / 100;
const cig = (pm: number) => pm / CIG_UGM3;

const nowSec = Math.floor(Date.now() / 1000);
const cities = loadCities();
const hist = loadHistory();
const latest: Latest = existsSync(LATEST) ? JSON.parse(readFileSync(LATEST, 'utf8')) : { fetchedAt: 0, cities: {} };

// Season dates are anchored on India (primary audience) so every city shares one calendar.
const refToday = localDate(nowSec, 'Asia/Kolkata');
const from = seasonStart(refToday);
// Last day most cities have (far-east cities finish a local day hours before India does).
const histDates = [...hist.keys()].sort().filter((d) => hist.get(d)!.size >= cities.length * 0.5);
const lastHist = histDates.at(-1) ?? addDays(refToday, -1);
const seasonDays = dateRange(from, lastHist < from ? from : lastHist);

rmSync(OUT, { recursive: true, force: true });
mkdirSync(new URL('city/', OUT), { recursive: true });

const countries: Record<string, string> = {};
const rows: unknown[][] = [];
const bin = new Uint8Array((seasonDays.length + 1) * cities.length).fill(255);

cities.forEach((c, ci) => {
  countries[c.country] = c.countryName;
  const today = localDate(nowSec, c.timezone);
  const yday = addDays(today, -1);

  // Season series (cigarettes per day) and total.
  let total = 0;
  let lastDate: string | null = null;
  const daily: (number | null)[] = seasonDays.map((d, di) => {
    const pm = hist.get(d)?.get(c.id);
    if (pm == null) return null;
    const v = cig(pm);
    total += v;
    lastDate = d;
    bin[di * cities.length + ci] = Math.min(254, Math.round(v * 8));
    return v;
  });

  const l = latest.cities[c.id];
  // Today's full-day estimate (observed + forecast hours) if the fetched series starts today.
  let todayEst: number | null = null;
  let hourly: (number | null)[] = [];
  let t0 = 0;
  if (l) {
    t0 = l.t0;
    hourly = l.pm;
    const startDay = localDate(l.t0, c.timezone);
    // If the data is stale (series started yesterday or earlier), skip ahead to today's hours.
    const skip = 24 * Math.max(0, (Date.parse(today) - Date.parse(startDay)) / 86_400_000);
    const todayHours = l.pm.slice(skip, skip + 24).filter((v): v is number => v != null);
    if (todayHours.length >= 20) todayEst = cig(todayHours.reduce((a, b) => a + b, 0) / todayHours.length);
  }
  if (todayEst != null) bin[seasonDays.length * cities.length + ci] = Math.min(254, Math.round(todayEst * 8));

  const yPm = hist.get(yday)?.get(c.id);
  const y = yPm != null ? cig(yPm) : null;

  rows.push([c.id, c.name, c.region, c.country, c.lat, c.lon, y == null ? null : r1(y), todayEst == null ? null : r1(todayEst), Math.round(total)]);

  const last30From = addDays(lastHist, -29);
  const last30 = dateRange(last30From, lastHist).map((d) => {
    const pm = hist.get(d)?.get(c.id);
    return pm == null ? null : r2(cig(pm));
  });

  writeFileSync(
    new URL(`city/${c.id}.json`, OUT),
    JSON.stringify({
      id: c.id,
      name: c.name,
      region: c.region,
      country: c.countryName,
      tz: c.timezone,
      t0, // unix s, local midnight starting `pm`
      pm: hourly, // hourly µg/m³, up to 48 h
      fetched: l?.at ?? 0,
      yesterday: y == null ? null : r2(y),
      yesterdayDate: yday,
      last30From,
      last30, // cigarettes per day
      seasonFrom: from,
      seasonTotal: r1(total),
      seasonDays: daily.filter((v) => v != null).length,
      lastDate,
    }),
  );
});

const summary = {
  v: 1,
  updated: latest.fetchedAt, // unix s of last successful fetch (0 = never)
  built: nowSec,
  seasonFrom: from,
  seasonDays: seasonDays.length, // frames in season.bin = seasonDays + 1 (today)
  lastDate: lastHist,
  cols: ['id', 'name', 'region', 'cc', 'lat', 'lon', 'y', 't', 's'],
  countries,
  rows,
};
const summaryJson = JSON.stringify(summary);
writeFileSync(new URL('summary.json', OUT), summaryJson);
writeFileSync(new URL('season.bin', OUT), bin);

const kb = (n: number) => (n / 1024).toFixed(1) + ' KB';
console.log(
  `Generated ${cities.length} cities, season ${from} → ${lastHist} (${seasonDays.length} days)\n` +
    `  summary.json ${kb(summaryJson.length)} (gzip ${kb(gzipSync(summaryJson).length)})\n` +
    `  season.bin   ${kb(bin.length)} (gzip ${kb(gzipSync(bin).length)})\n` +
    `  latest data: ${latest.fetchedAt ? new Date(latest.fetchedAt * 1000).toISOString() : 'none'}`,
);
