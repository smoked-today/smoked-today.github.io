// One-off: build data/cities.json from GeoNames (CC BY 4.0).
// Usage: node scripts/build-cities.ts <dir containing cities15000.txt, admin1CodesASCII.txt, countryInfo.txt>
// Download from https://download.geonames.org/export/dump/ (unzip cities15000.zip first).
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { City } from './lib/types.ts';

const dir = process.argv[2];
if (!dir) {
  console.error('Usage: node scripts/build-cities.ts <geonames-dir>');
  process.exit(1);
}

const IN_MIN = 100_000;
const WORLD_MIN = 1_000_000;

const rows = (f: string) =>
  readFileSync(join(dir, f), 'utf8')
    .split('\n')
    .filter((l) => l && !l.startsWith('#'))
    .map((l) => l.split('\t'));

const admin1 = new Map(rows('admin1CodesASCII.txt').map((r) => [r[0], r[1]]));
const countries = new Map(rows('countryInfo.txt').map((r) => [r[0], r[4]]));

const slugify = (s: string) =>
  s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

type Raw = City & { gid: number };
const picked: Raw[] = [];
for (const r of rows('cities15000.txt')) {
  const [gid, name, ascii, , lat, lon, , fcode, cc, , a1] = r;
  const pop = +r[14];
  const tz = r[17];
  if (fcode === 'PPLX' || fcode === 'PPLH' || fcode === 'PPLQ') continue; // sections / historical
  if (!(cc === 'IN' ? pop >= IN_MIN : pop >= WORLD_MIN)) continue;
  picked.push({
    gid: +gid,
    id: '',
    name: /^[\x20-\x7e]+$/.test(name) ? name : ascii || name,
    region: admin1.get(`${cc}.${a1}`) ?? '',
    country: cc,
    countryName: countries.get(cc) ?? cc,
    lat: +(+lat).toFixed(3),
    lon: +(+lon).toFixed(3),
    population: pop,
    timezone: tz,
  });
}

// Indian cities first, then by population, so Indian cities win the bare slug.
picked.sort((a, b) => (a.country === 'IN' ? 0 : 1) - (b.country === 'IN' ? 0 : 1) || b.population - a.population);
const used = new Map<string, string>(); // slug -> country of its holder
for (const c of picked) {
  const base = slugify(c.name) || String(c.gid);
  let id = base;
  // Clash abroad -> country suffix (hyderabad-pk); clash at home -> state (aurangabad-bihar).
  if (used.has(id)) id = used.get(id) === c.country ? `${base}-${slugify(c.region)}` : `${base}-${c.country.toLowerCase()}`;
  if (used.has(id)) id = `${base}-${c.gid}`;
  used.set(id, c.country);
  c.id = id;
}

picked.sort((a, b) => b.population - a.population);
const out: City[] = picked.map(({ gid: _g, ...c }) => c);
writeFileSync(
  new URL('../data/cities.json', import.meta.url),
  '[\n' + out.map((c) => JSON.stringify(c)).join(',\n') + '\n]\n',
);
const india = out.filter((c) => c.country === 'IN').length;
console.log(`Wrote ${out.length} cities (${india} in India, ${out.length - india} elsewhere)`);
