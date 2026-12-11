// One-off: simplified land outline for small screens (public/land-lo.json) from public/land.json.
//   node scripts/land-lo.ts [quantile]   (default 0.3 = keep the top 30% of points by weight)
import { readFileSync, writeFileSync } from 'node:fs';
import { presimplify, simplify, quantile, filter, filterWeight } from 'topojson-simplify';
import { quantize } from 'topojson-client';

const src = new URL('../public/land.json', import.meta.url);
const q = Number(process.argv[2] ?? 0.3);
const topo = JSON.parse(readFileSync(src, 'utf8'));
const pre = presimplify(topo);
const min = quantile(pre, q); // q = share of points to keep
let out = simplify(pre, min);
out = filter(out, filterWeight(out, min * 4)); // drop tiny islands
// Strip the presimplify weights (3rd coordinate), drop empty arcs' points, re-quantise.
out.arcs = out.arcs.map((a: number[][]) => a.map((p) => [p[0], p[1]]));
out = quantize(out, 1e4);
const pts = out.arcs.reduce((n: number, a: unknown[]) => n + a.length, 0);
writeFileSync(new URL('../public/land-lo.json', import.meta.url), JSON.stringify(out));
console.log(`land-lo.json: ${pts} points`);
