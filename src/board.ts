// Leaderboard: most polluted cities in India / the world for the selected day.
// It is also the non-visual equivalent of the globe: rows select cities on it.
import { R, distKm, type Summary } from './data.ts';
import { t, nf1, fmtDate } from './i18n/index.ts';

const $ = (id: string) => document.getElementById(id)!;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const TOP = 10;

let S: Summary;
let values: ArrayLike<number | null> = [];
let dateIso = '';
let scope: 'in' | 'w' = 'in';
let selected = '';
let isToday = false;

const CLUSTER_KM = 50;
let heads: boolean[] = [];

/**
 * Only the largest city within CLUSTER_KM is ranked (rows are sorted by population), so a
 * metro's suburbs, which share the model's ~45 km grid cells, don't fill the list.
 */
function findHeads() {
  heads = S.rows.map((r, i) => {
    for (let j = 0; j < i; j++) {
      const o = S.rows[j];
      if (Math.abs(o[R.lat] - r[R.lat]) < 0.5 && distKm(o[R.lat], o[R.lon], r[R.lat], r[R.lon]) < CLUSTER_KM) return false;
    }
    return true;
  });
}

function top(): number[] {
  const idx = S.rows
    .map((_, i) => i)
    .filter((i) => heads[i] && values[i] != null && (scope === 'w' || S.rows[i][R.cc] === 'IN'));
  return idx.sort((a, b) => values[b]! - values[a]! || a - b).slice(0, TOP);
}

function render() {
  const o = top();
  const max = o.length ? values[o[0]]! : 1;
  $('board-h').textContent = t('board_title');
  const date = isToday ? t('board_today') : fmtDate(dateIso, { weekday: 'long', month: 'long', day: 'numeric' });
  $('board-sub').textContent = dateIso ? t('board_sub', { date }) : '';
  $('board-list').innerHTML = o
    .map((i, n) => {
      const r = S.rows[i];
      const v = values[i]!;
      const where = r[R.cc] === 'IN' ? r[R.region] : S.countries[r[R.cc]];
      return `<li><button class="row${r[R.id] === selected ? ' on' : ''}" data-id="${r[R.id]}" aria-label="${esc(t('board_row', { rank: n + 1, name: `${r[R.name]}, ${where}`, n: nf1.format(v) }))}"><span class="n">${n + 1}</span><span class="c">${esc(r[R.name])}<small>${esc(where)}</small></span><span class="v">${nf1.format(v)}</span><span class="bar"><i style="width:${((v / max) * 100).toFixed(1)}%"></i></span></button></li>`;
    })
    .join('');
}

export function initBoard(s: Summary, onSelect: (id: string) => void) {
  S = s;
  findHeads();
  values = s.rows.map((r) => r[R.y]);
  dateIso = s.lastDate;
  const tabs = [$('tab-in'), $('tab-w')];
  for (const b of tabs)
    b.addEventListener('click', () => {
      scope = b.id === 'tab-in' ? 'in' : 'w';
      tabs.forEach((x) => x.setAttribute('aria-selected', String(x === b)));
      render();
    });
  $('board-list').addEventListener('click', (e) => {
    const b = (e.target as Element).closest('.row') as HTMLElement | null;
    if (b) onSelect(b.dataset.id!);
  });
  render();
}

/** Show a given day (from the globe's scrubber); values are cigarettes per city in summary row order. */
export function setBoardDay(iso: string, v: ArrayLike<number | null>, today = false) {
  if (iso === dateIso && v === values) return;
  dateIso = iso;
  isToday = today;
  values = v;
  render();
}

export function setBoardSelected(id: string) {
  selected = id;
  for (const b of document.querySelectorAll<HTMLElement>('#board-list .row')) b.classList.toggle('on', b.dataset.id === id);
}
