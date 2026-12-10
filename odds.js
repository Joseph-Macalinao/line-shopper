// American odds -> decimal payout per $1 (includes stake)
export const toDecimal = a => (a > 0 ? 1 + a / 100 : 1 + 100 / -a);
export const impliedProb = a => 1 / toDecimal(a);
export const fmt = a => (a > 0 ? `+${a}` : `${a}`);
export const toAmerican = p => Math.round(p >= 0.5 ? (-100 * p) / (1 - p) : (100 * (1 - p)) / p);

const keyOf = o => `${o.description ?? ''}|${o.name}|${o.point ?? ''}`;

// Fair (no-vig) probability per outcome: de-vig each book's own market, then average across books.
// Props are de-vigged per player+line (Over/Under pair); everything else per whole market.
export function fairProbs(event, marketKey) {
  const acc = new Map();
  for (const bm of event.bookmakers) {
    const m = bm.markets.find(x => x.key === marketKey);
    if (!m) continue;
    for (const g of Map.groupBy(m.outcomes, o => (o.description ? `${o.description}|${o.point}` : '')).values()) {
      if (g.length < 2) continue; // one-sided (e.g. anytime TD "Yes" only): vig can't be removed
      const total = g.reduce((s, o) => s + impliedProb(o.price), 0);
      for (const o of g) {
        const a = acc.get(keyOf(o)) ?? { sum: 0, n: 0 };
        a.sum += impliedProb(o.price) / total;
        a.n++;
        acc.set(keyOf(o), a);
      }
    }
  }
  return new Map([...acc].map(([k, a]) => [k, a.sum / a.n]));
}

// Best price per outcome across books, with fair prob and EV of that best price.
// Spreads/totals/props are keyed by point too, so "Lakers -3.5" and "Lakers -4" are separate rows.
export function bestLines(event, marketKey) {
  const fair = fairProbs(event, marketKey);
  const lines = new Map();
  for (const bm of event.bookmakers) {
    const m = bm.markets.find(x => x.key === marketKey);
    if (!m) continue;
    for (const o of m.outcomes) {
      const k = keyOf(o);
      if (!lines.has(k)) lines.set(k, { name: o.name, description: o.description, point: o.point, price: null, book: null, all: [], fair: fair.get(k) ?? null });
      const l = lines.get(k);
      l.all.push({ book: bm.title, price: o.price });
      if (l.book === null || toDecimal(o.price) > toDecimal(l.price)) Object.assign(l, { price: o.price, book: bm.title });
    }
  }
  for (const l of lines.values()) {
    l.all.sort((a, b) => toDecimal(b.price) - toDecimal(a.price));
    l.ev = l.fair === null ? null : l.fair * toDecimal(l.price) - 1;
  }
  return [...lines.values()].sort((a, b) =>
    (a.description ?? '').localeCompare(b.description ?? '') || a.name.localeCompare(b.name) || (a.point ?? 0) - (b.point ?? 0));
}

// Moneyline only: >0 means betting every outcome at its best price locks in that profit fraction.
// shortcut: no arb check for spreads/totals (needs matching opposite points), add if wanted.
export const arbMargin = lines => 1 - lines.reduce((s, l) => s + impliedProb(l.price), 0);
