import { search, R, type Row, type Summary } from './data.ts';
import { t, nf1 } from './i18n/index.ts';

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

/** Accessible combobox over summary rows. Calls onPick(id) when a city is chosen. */
export function initSearch(getSummary: () => Summary | null, onPick: (id: string) => void) {
  const q = document.getElementById('q') as HTMLInputElement;
  const list = document.getElementById('q-list')!;
  let items: Row[] = [];
  let active = -1;

  const close = () => {
    list.hidden = true;
    q.setAttribute('aria-expanded', 'false');
    q.removeAttribute('aria-activedescendant');
    active = -1;
  };
  const mark = (i: number) => {
    active = i;
    [...list.children].forEach((li, j) => li.setAttribute('aria-selected', String(j === i)));
    if (i >= 0) q.setAttribute('aria-activedescendant', `q-o${i}`);
  };
  const pick = (i: number) => {
    const r = items[i];
    if (!r) return;
    q.value = '';
    close();
    q.blur();
    onPick(r[R.id]);
  };

  q.addEventListener('input', () => {
    const s = getSummary();
    if (!s) return;
    items = search(s.rows, q.value);
    if (!q.value.trim()) return close();
    list.innerHTML = items.length
      ? items
          .map((r, i) => {
            const where = [r[R.region] !== r[R.name] ? r[R.region] : '', s.countries[r[R.cc]]].filter(Boolean).join(', ');
            const v = r[R.t] ?? r[R.y];
            return `<li role="option" id="q-o${i}" data-i="${i}" aria-selected="false"><span class="r-name"><b>${esc(r[R.name])}</b><span class="r-where">${esc(where)}</span></span>${v == null ? '' : `<span class="r-v">${nf1.format(v)}</span>`}</li>`;
          })
          .join('')
      : `<li class="r-none" aria-disabled="true">${esc(t('search_none'))}</li>`;
    list.hidden = false;
    q.setAttribute('aria-expanded', 'true');
    mark(items.length ? 0 : -1);
  });
  q.addEventListener('keydown', (e) => {
    if (list.hidden) return;
    if (e.key === 'ArrowDown') mark(Math.min(items.length - 1, active + 1));
    else if (e.key === 'ArrowUp') mark(Math.max(0, active - 1));
    else if (e.key === 'Enter') pick(active);
    else if (e.key === 'Escape') close();
    else return;
    e.preventDefault();
  });
  list.addEventListener('pointerdown', (e) => {
    const li = (e.target as Element).closest('li[data-i]') as HTMLElement | null;
    if (li) {
      e.preventDefault();
      pick(+li.dataset.i!);
    }
  });
  q.addEventListener('blur', () => setTimeout(close, 150));
}

export function setProminent(msg: string | null) {
  const box = document.getElementById('search')!;
  const m = document.getElementById('search-msg')!;
  box.classList.toggle('prominent', !!msg);
  m.hidden = !msg;
  m.textContent = msg ?? '';
}
