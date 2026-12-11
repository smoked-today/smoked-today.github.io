import { en, type Strings } from './en.ts';

const langs: Record<string, Strings> = { en };
export const lang = 'en';
const S = langs[lang];
const pr = new Intl.PluralRules(lang);

type Key = keyof Strings;

/** t('hero_yesterday', { n: 3.1 }); pass `count` to choose a plural form. */
export function t(key: Key, vars: Record<string, string | number> = {}, count?: number): string {
  const v = S[key] as string | readonly string[];
  let s = typeof v === 'string' ? v : v[pr.select(count ?? 2) === 'one' ? 0 : 1];
  for (const k in vars) s = s.replaceAll(`{${k}}`, String(vars[k]));
  return s;
}

export const nf1 = new Intl.NumberFormat(lang, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
export const nf0 = new Intl.NumberFormat(lang, { maximumFractionDigits: 0 });
export const fmtDate = (iso: string, opts: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric' }) =>
  new Date(iso + 'T12:00:00Z').toLocaleDateString(lang, { ...opts, timeZone: 'UTC' });

export function ago(unixSec: number, nowMs = Date.now()): string {
  const m = Math.max(0, Math.round((nowMs / 1000 - unixSec) / 60));
  if (m < 2) return t('just_now');
  if (m < 90) return t('ago_min', { n: m }, m);
  const h = Math.round(m / 60);
  if (h < 36) return t('ago_hour', { n: h }, h);
  const d = Math.round(h / 24);
  return t('ago_day', { n: d }, d);
}
