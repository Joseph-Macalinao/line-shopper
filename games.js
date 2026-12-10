// Game-winner matchup read from ESPN standings + team schedules.
import { PROPS, sameTeam, getJson } from './stats.js';

const SITE = 'https://site.api.espn.com/apis';
const nick = t => t.team.split(' ').at(-1);
const ord = n => n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
const sgn = x => `${x >= 0 ? '+' : ''}${x.toFixed(1)}`;
const pct = p => `${(p * 100).toFixed(0)}%`;
const winPct = rec => { const [w, l, t = 0] = (rec ?? '').split('-').map(Number); return w + l + t ? (w + t / 2) / (w + l + t) : null; };
const wl = gs => `${gs.filter(g => g.won).length}-${gs.filter(g => !g.won).length}`;

// Standard normal CDF (Abramowitz-Stegun erf approximation, error < 1e-7).
export function phi(x) {
  const t = 1 / (1 + (0.3275911 * Math.abs(x)) / Math.SQRT2);
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp((-x * x) / 2);
  return x >= 0 ? (1 + y) / 2 : (1 - y) / 2;
}

// Standings JSON -> [{team, id, record, home, road, streak, ppg, opp, net, *Rank}], rank 1 = best.
export function parseStandings(json) {
  const out = [];
  const walk = n => {
    for (const e of n.standings?.entries ?? []) {
      const v = Object.fromEntries(e.stats.map(s => [s.type, s]));
      const num = k => v[k]?.value ?? 0, gp = num('wins') + num('losses') + num('ties');
      if (!gp) continue;
      out.push({ team: e.team.displayName, id: e.team.id, record: v.total?.displayValue, home: v.home?.displayValue,
        road: v.road?.displayValue, streak: v.streak?.displayValue, ppg: num('pointsfor') / gp, opp: num('pointsagainst') / gp });
    }
    (n.children ?? []).forEach(walk);
  };
  walk(json);
  out.forEach(t => (t.net = t.ppg - t.opp));
  for (const [k, desc] of [['ppg', true], ['opp', false], ['net', true]])
    [...out].sort((a, b) => (desc ? b[k] - a[k] : a[k] - b[k])).forEach((t, i) => (t[`${k}Rank`] = i + 1));
  return out;
}

// Team schedule JSON -> completed games newest first: [{date, opp, home, pf, pa, won}].
export function parseSchedule(json, team) {
  return (json.events ?? []).flatMap(e => {
    const c = e.competitions?.[0];
    if (!c?.status?.type?.completed) return [];
    const me = c.competitors.find(t => sameTeam(t.team.displayName, team)), them = c.competitors.find(t => t !== me);
    if (!me || !them) return [];
    const pf = +(me.score?.value ?? me.score), pa = +(them.score?.value ?? them.score);
    return [{ date: e.date, opp: them.team.displayName, home: me.homeAway === 'home', pf, pa, won: pf > pa }];
  }).sort((a, b) => b.date.localeCompare(a.date));
}

const cache = new Map();
const once = (k, f) => {
  if (!cache.has(k)) cache.set(k, f().catch(e => { cache.delete(k); throw e; }));
  return cache.get(k);
};
export const standings = sk => once(`st:${sk}`, async () => parseStandings(await getJson(`${SITE}/v2/sports/${PROPS[sk].path}/standings`)));
export const schedule = (sk, t) => once(`sc:${sk}:${t.id}`, async () => parseSchedule(await getJson(`${SITE}/site/v2/sports/${PROPS[sk].path}/teams/${t.id}/schedule`), t.team));

// market: {type:'h2h', fair} (home win) | {type:'spreads', point, fair} (home line) | {type:'totals', point, fair} (Over) | null
// shortcut: the model is season point differential + home edge only; no injuries, pace or schedule strength.
export function gameNotes({ sportKey, H, A, hSched, aSched, when, market }) {
  const { hfa, sd, sdTotal } = PROPS[sportKey];
  const notes = [], votes = [];
  const vote = (side, label) => side && votes.push({ team: nick(side), label });
  const pick = (a, b, gap) => (a - b >= gap - 1e-9 ? H : b - a >= gap - 1e-9 ? A : null); // epsilon: .7 - .5 < .2 in floats

  notes.push(`${nick(H)} ${H.record} (${H.home} at home) vs ${nick(A)} ${A.record} (${A.road} on the road).`);
  vote(pick(winPct(H.home) ?? 0, winPct(A.road) ?? 0, 0.15), 'home/road record');
  notes.push(`Point differential per game: ${nick(H)} ${sgn(H.net)} (${ord(H.netRank)}), ${nick(A)} ${sgn(A.net)} (${ord(A.netRank)}).`);
  vote(pick(H.net, A.net, 1), 'point differential');
  notes.push(`${nick(H)} offense ${H.ppg.toFixed(1)} PPG (${ord(H.ppgRank)}) vs ${nick(A)} defense allowing ${A.opp.toFixed(1)} (${ord(A.oppRank)}); ` +
    `${nick(A)} offense ${A.ppg.toFixed(1)} (${ord(A.ppgRank)}) vs ${nick(H)} defense ${H.opp.toFixed(1)} (${ord(H.oppRank)}).`);

  const h10 = hSched.slice(0, 10), a10 = aSched.slice(0, 10);
  if (h10.length && a10.length) {
    notes.push(`Last ${Math.min(h10.length, a10.length) === 10 ? 10 : 'few'} games: ${nick(H)} ${wl(h10)} (streak ${H.streak}), ${nick(A)} ${wl(a10)} (streak ${A.streak}).`);
    vote(pick(h10.filter(g => g.won).length / h10.length, a10.filter(g => g.won).length / a10.length, 0.2), 'recent form');
  }
  const rest = s => (s[0] ? Math.round((when - new Date(s[0].date)) / 864e5) : null);
  const hr = rest(hSched), ar = rest(aSched);
  if (hr != null && ar != null && (Math.abs(hr - ar) >= 2 || (Math.min(hr, ar) <= 1 && hr !== ar))) {
    const tag = d => (d <= 1 ? ' (back-to-back)' : d >= 10 ? ' (off a bye)' : '');
    notes.push(`Rest: ${nick(H)} ${hr} day${hr === 1 ? '' : 's'}${tag(hr)}, ${nick(A)} ${ar} day${ar === 1 ? '' : 's'}${tag(ar)}.`);
    vote(pick(hr, ar, 1), 'rest');
  }
  const h2h = hSched.filter(g => sameTeam(g.opp, A.team));
  if (h2h.length) {
    const m = h2h.reduce((s, g) => s + g.pf - g.pa, 0) / h2h.length;
    notes.push(`This season ${nick(H)} are ${wl(h2h)} vs ${nick(A)} (avg margin ${sgn(m)}).`);
    vote(pick(h2h.filter(g => g.won).length, h2h.filter(g => !g.won).length, 1), 'head-to-head');
  }

  const hPts = (H.ppg + A.opp) / 2 + hfa / 2, aPts = (A.ppg + H.opp) / 2 - hfa / 2, margin = hPts - aPts, total = hPts + aPts;
  notes.push(`Model projection: ${nick(H)} ${hPts.toFixed(0)}, ${nick(A)} ${aPts.toFixed(0)} (${Math.abs(margin) < 0.5 ? 'about even' : `${nick(margin > 0 ? H : A)} by ${Math.abs(margin).toFixed(1)}`}, total ${total.toFixed(1)}).`);

  let lean = 'No market to compare', value = null;
  const edge = (p, fair, yes, no) => {
    if (fair == null) return `Model: ${yes} ${pct(p)}`;
    if (p - fair >= 0.03) return (value = `Value on ${yes} (model ${pct(p)} vs market ${pct(fair)})`);
    if (fair - p >= 0.03) return (value = `Value on ${no} (model ${pct(1 - p)} vs market ${pct(1 - fair)})`);
    return `Model agrees with market (${yes} ${pct(p)} vs ${pct(fair)})`;
  };
  const pt = x => `${x > 0 ? '+' : ''}${x}`;
  if (market?.type === 'h2h') lean = edge(phi(margin / sd), market.fair, nick(H), nick(A));
  if (market?.type === 'spreads') lean = edge(phi((margin + market.point) / sd), market.fair, `${nick(H)} ${pt(market.point)}`, `${nick(A)} ${pt(-market.point)}`);
  if (market?.type === 'totals') lean = edge(phi((total - market.point) / sdTotal), market.fair, `Over ${market.point}`, `Under ${market.point}`);
  const hv = votes.filter(v => v.team === nick(H)).length, av = votes.length - hv;
  const tally = votes.length ? ` · signals ${Math.max(hv, av)}-${Math.min(hv, av)} ${hv === av ? 'split' : hv > av ? nick(H) : nick(A)}` : '';
  return { notes, votes, lean: lean + tally, value: !!value };
}
