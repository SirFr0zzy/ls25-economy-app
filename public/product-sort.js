// Sortierbare Produkttabelle: Klick auf <th data-sort="…"><button class="th-sort">…</button></th>.
// Die gewählte Sortierung wird pro Browser unter storageKey gemerkt.

const TEXT_COLUMNS = new Set(['name', 'hint']);
const sortValue = {
  name: (p) => p.name,
  base_price: (p) => p.base_price,
  demand_factor: (p) => p.demand_factor,
  random_factor: (p) => p.random_factor,
  price: (p) => p.price,
  delta: (p) => (p.base_price ? p.price / p.base_price - 1 : 0),
  change: (p) => p.change ?? 0,
  hint: (p) => p.hint ?? '',
};

/**
 * @param {{ storageKey: string, thead: HTMLElement, onChange: () => void }} opts
 * @returns {{ apply(products: object[]): object[], renderHeaders(): void }}
 */
export function createProductSort({ storageKey, thead, onChange }) {
  let sort = { key: 'name', dir: 'asc' };
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    if (saved && sortValue[saved.key] && ['asc', 'desc'].includes(saved.dir)) sort = saved;
  } catch { /* ohne Speicher einfach Standard */ }

  thead.addEventListener('click', (e) => {
    const th = e.target.closest('th[data-sort]');
    if (!th) return;
    const key = th.dataset.sort;
    // Gleiche Spalte: Richtung umdrehen. Neue Spalte: Text A→Z, Zahlen groß→klein
    sort = key === sort.key
      ? { key, dir: sort.dir === 'asc' ? 'desc' : 'asc' }
      : { key, dir: TEXT_COLUMNS.has(key) ? 'asc' : 'desc' };
    try { localStorage.setItem(storageKey, JSON.stringify(sort)); } catch { /* egal */ }
    onChange();
  });

  return {
    apply(products) {
      const get = sortValue[sort.key];
      const factor = sort.dir === 'asc' ? 1 : -1;
      return [...products].sort((a, b) => {
        const va = get(a), vb = get(b);
        // Leere Hinweise immer ans Ende
        if (sort.key === 'hint' && !va !== !vb) return va ? -1 : 1;
        const cmp = TEXT_COLUMNS.has(sort.key)
          ? String(va).localeCompare(String(vb), 'de', { sensitivity: 'base' })
          : va - vb;
        return cmp * factor || a.name.localeCompare(b.name, 'de');
      });
    },
    renderHeaders() {
      thead.querySelectorAll('th[data-sort]').forEach((th) => {
        const active = th.dataset.sort === sort.key;
        th.classList.toggle('sorted', active);
        th.setAttribute('aria-sort', active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none');
        th.querySelector('button').dataset.arrow = active ? (sort.dir === 'asc' ? '▲' : '▼') : '';
      });
    },
  };
}
