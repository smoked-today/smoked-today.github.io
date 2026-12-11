// data/history.csv: date,city_id,avg_pm25 — one row per city per local day.
// Kept sorted by date (then city order in cities.json), so each daily run appends at the end.
import { existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import type { City } from './types.ts';

export const HISTORY = new URL('../../data/history.csv', import.meta.url);
export const CITIES = new URL('../../data/cities.json', import.meta.url);
const HEADER = 'date,city_id,avg_pm25';

export const loadCities = (): City[] => JSON.parse(readFileSync(CITIES, 'utf8'));

/** date -> city id -> mean PM2.5 */
export type History = Map<string, Map<string, number>>;

export function loadHistory(): History {
  const h: History = new Map();
  if (!existsSync(HISTORY)) return h;
  const lines = readFileSync(HISTORY, 'utf8').split('\n');
  for (let i = 1; i < lines.length; i++) {
    const l = lines[i];
    if (!l) continue;
    const [d, id, v] = l.split(',');
    let m = h.get(d);
    if (!m) h.set(d, (m = new Map()));
    m.set(id, +v);
  }
  return h;
}

export function setDay(h: History, date: string, id: string, pm: number) {
  let m = h.get(date);
  if (!m) h.set(date, (m = new Map()));
  m.set(id, Math.round(pm * 10) / 10);
}

export function saveHistory(h: History, cities: City[]) {
  const order = new Map(cities.map((c, i) => [c.id, i]));
  const out = [HEADER];
  for (const d of [...h.keys()].sort()) {
    const m = h.get(d)!;
    const ids = [...m.keys()].sort((a, b) => (order.get(a) ?? 1e9) - (order.get(b) ?? 1e9) || a.localeCompare(b));
    for (const id of ids) out.push(`${d},${id},${m.get(id)!.toFixed(1)}`);
  }
  const tmp = new URL(HISTORY.href + '.tmp');
  writeFileSync(tmp, out.join('\n') + '\n');
  renameSync(tmp, HISTORY);
}

/** The smog season starts on Oct 1; it rolls over each Oct 1. */
export function seasonStart(today: string): string {
  const [y, m] = today.split('-').map(Number);
  return `${m >= 10 ? y : y - 1}-10-01`;
}

export function addDays(date: string, n: number): string {
  const t = Date.parse(date + 'T00:00:00Z') + n * 86_400_000;
  return new Date(t).toISOString().slice(0, 10);
}

export function dateRange(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

/** Berkeley Earth rule of thumb: 22 µg/m³ for 24 h ≈ 1 cigarette. */
export const CIG_UGM3 = 22;
