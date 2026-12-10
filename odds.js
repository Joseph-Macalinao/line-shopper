// American odds -> decimal payout per $1 (includes stake)
export const toDecimal = a => (a > 0 ? 1 + a / 100 : 1 + 100 / -a);
export const impliedProb = a => 1 / toDecimal(a);
export const fmt = a => (a > 0 ? `+${a}` : `${a}`);

// Best price per outcome across books. Spreads/totals are grouped by point too,
// so "Lakers -3.5" and "Lakers -4" are separate rows.
export function bestLines(event, marketKey) {
  const lines = new Map();
  for (const bm of event.bookmakers) {
    const m = bm.markets.find(x => x.key === marketKey);
    if (!m) continue;
    for (const o of m.outcomes) {
      const k = `${o.name}|${o.point ?? ''}`;
      if (!lines.has(k)) lines.set(k, { name: o.name, point: o.point, price: null, book: null, all: [] });
      const l = lines.get(k);
      l.all.push({ book: bm.title, price: o.price });
      if (l.book === null || toDecimal(o.price) > toDecimal(l.price)) Object.assign(l, { price: o.price, book: bm.title });
    }
  }
  for (const l of lines.values()) l.all.sort((a, b) => toDecimal(b.price) - toDecimal(a.price));
  return [...lines.values()].sort((a, b) => a.name.localeCompare(b.name) || (a.point ?? 0) - (b.point ?? 0));
}

// Moneyline only: >0 means betting every outcome at its best price locks in that profit fraction.
// shortcut: no arb check for spreads/totals (needs matching opposite points), add if wanted.
export const arbMargin = lines => 1 - lines.reduce((s, l) => s + impliedProb(l.price), 0);
