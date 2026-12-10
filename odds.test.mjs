import assert from 'node:assert/strict';
import { toDecimal, impliedProb, bestLines, arbMargin } from './odds.js';

assert.equal(toDecimal(100), 2);
assert.equal(toDecimal(-200), 1.5);
assert.ok(Math.abs(impliedProb(-110) - 0.5238) < 1e-4);

const ev = { bookmakers: [
  { title: 'A', markets: [{ key: 'h2h', outcomes: [{ name: 'X', price: -120 }, { name: 'Y', price: 100 }] }] },
  { title: 'B', markets: [{ key: 'h2h', outcomes: [{ name: 'X', price: -105 }, { name: 'Y', price: -110 }] }] },
  { title: 'C', markets: [{ key: 'spreads', outcomes: [{ name: 'X', price: -110, point: -3.5 }] }] },
]};
const h2h = bestLines(ev, 'h2h');
assert.deepEqual(h2h.map(l => [l.name, l.price, l.book]), [['X', -105, 'B'], ['Y', 100, 'A']]);
assert.ok(arbMargin(h2h) < 0); // -105/+100 is not an arb
assert.ok(arbMargin([{ price: 110 }, { price: 105 }]) > 0); // +110/+105 is
assert.equal(bestLines(ev, 'spreads')[0].point, -3.5);
console.log('all tests passed');

// fair odds / EV: two books at -110/-110 de-vig to 50/50; an outlier +110 is then +EV
import { fairProbs } from './odds.js';
const ev2 = { bookmakers: [
  { title: 'A', markets: [{ key: 'h2h', outcomes: [{ name: 'X', price: -110 }, { name: 'Y', price: -110 }] }] },
  { title: 'B', markets: [{ key: 'h2h', outcomes: [{ name: 'X', price: 110 }, { name: 'Y', price: -130 }] }] },
  { title: 'C', markets: [{ key: 'h2h', outcomes: [{ name: 'X', price: -110 }, { name: 'Y', price: -110 }] }] },
]};
const f = fairProbs(ev2, 'h2h');
assert.ok(Math.abs(f.get('|X|') + f.get('|Y|') - 1) < 1e-9); // fair probs sum to 1
const x = bestLines(ev2, 'h2h').find(l => l.name === 'X');
assert.equal(x.price, 110);
assert.ok(x.ev > 0);
// props: de-vig per player+line, one-sided outcomes get no fair price
const pr = { bookmakers: [{ title: 'A', markets: [{ key: 'player_points', outcomes: [
  { name: 'Over', description: 'P1', point: 20.5, price: -110 }, { name: 'Under', description: 'P1', point: 20.5, price: -110 },
  { name: 'Over', description: 'P2', point: 10.5, price: -110 }] }] }] };
const pl = bestLines(pr, 'player_points');
assert.ok(Math.abs(pl.find(l => l.description === 'P1' && l.name === 'Over').fair - 0.5) < 1e-9);
assert.equal(pl.find(l => l.description === 'P2').fair, null);

// gamelog parsing: preseason skipped, "5-7" read as 5, sums multiple stats
import { gameValues, summarize } from './stats.js';
const log = { names: ['points', 'threePointFieldGoalsMade-threePointFieldGoalsAttempted'],
  events: { a: { gameDate: '2026-12-01', opponent: { displayName: 'T1' } }, b: { gameDate: '2026-12-03', opponent: { displayName: 'T2' } }, c: { gameDate: '2026-10-01', opponent: { displayName: 'T3' } } },
  seasonTypes: [
    { displayName: 'Regular Season', categories: [{ type: 'event', events: [{ eventId: 'a', stats: ['20', '5-7'] }, { eventId: 'b', stats: ['30', '2-4'] }] }] },
    { displayName: 'Preseason', categories: [{ type: 'event', events: [{ eventId: 'c', stats: ['99', '9-9'] }] }] }] };
assert.deepEqual(gameValues(log, ['points']).map(g => g.value), [30, 20]);
assert.deepEqual(gameValues(log, ['points', 'threePointFieldGoalsMade-threePointFieldGoalsAttempted']).map(g => g.value), [32, 25]);
assert.deepEqual(gameValues(log, ['rebounds']), []);
assert.deepEqual(summarize(gameValues(log, ['points']), 25), { n: 2, avg: 25, over: 1 });
console.log('fair/props/stats tests passed');

import { sameTeam } from './stats.js';
assert.ok(sameTeam('LA Clippers', 'Los Angeles Clippers'));
assert.ok(!sameTeam('Los Angeles Lakers', 'Los Angeles Clippers'));
assert.ok(!sameTeam(null, 'Minnesota Vikings'));
console.log('team matching tests passed');

// ranking: per team by main line (most books), alt lines kept, unknown team goes last
import { rankByTeam } from './stats.js';
const L = (name, point, books) => ({ description: name, name: 'Over', point, all: Array(books).fill({}) });
const bp = new Map([
  ['A1', [L('A1', 40.5, 1), L('A1', 60.5, 5)]], // main line 60.5 (5 books), alt 40.5
  ['A2', [L('A2', 70.5, 3)]], ['B1', [L('B1', 20.5, 3)]], ['X', [L('X', 99.5, 3)]]]);
const teamOf = n => ({ A1: 'LA Clippers', A2: 'LA Clippers', B1: 'Denver Nuggets' }[n] ?? null);
const r = rankByTeam(bp, ['Los Angeles Clippers', 'Denver Nuggets'], teamOf);
assert.deepEqual(r.map(([t, ps]) => [t, ps.map(p => p.name)]),
  [['Los Angeles Clippers', ['A2', 'A1']], ['Denver Nuggets', ['B1']], [null, ['X']]]);
assert.deepEqual(r[0][1][1].lines.map(g => g[0].point), [60.5, 40.5]);
console.log('ranking tests passed');

// defense ranks + matchup notes
import { defenseRanks, matchupNotes } from './stats.js';
const team = (name, allowed, gp) => ({ team: { displayName: name }, categories: [
  { name: 'general', displayName: 'Own General', values: [gp] },
  { name: 'receiving', displayName: 'Own Receiving', values: [999] },
  { name: 'receiving', displayName: 'Opponent Receiving', values: [allowed] }] });
const bt = { categories: [{ name: 'general', names: ['gamesPlayed'] }, { name: 'general' }, { name: 'receiving', names: ['receptions'] }],
  teams: [team('Team A', 260, 13), team('Team B', 130, 13), team('Team C', 195, 13)] };
const rk = defenseRanks(bt, ['receiving', 'receptions', true]);
assert.deepEqual(rk.map(r => [r.team, r.value, r.rank]), [['Team B', 10, 1], ['Team C', 15, 2], ['Team A', 20, 3]]);
assert.deepEqual(defenseRanks(bt, ['receiving', 'nope']), []);
// tonight vs soft Team A; player does well vs soft (A), badly vs tough (B)
const gm = (opp, value, d) => ({ opp, value, date: `2026-11-${String(d).padStart(2, '0')}` });
const games = [gm('Team A', 9, 20), gm('Team B', 3, 19), gm('Team A', 8, 18), gm('Team B', 4, 17), gm('Team A', 7, 16),
  gm('Team B', 2, 15), gm('Team C', 5, 14), gm('Team A', 9, 13), gm('Team B', 3, 12), gm('Team C', 6, 11)];
const mn = matchupNotes({ name: 'Marvin Harrison Jr.', games, line: 5.5, opp: 'Team A', ranks: rk, allows: 'receptions' });
assert.match(mn.notes[0], /allow 20\.0 receptions per game \(3rd fewest of 3\), a soft matchup/);
assert.match(mn.notes[1], /Harrison averages 3\.0 .* 8\.3/);
assert.ok(mn.votes.find(v => v.label === 'vs soft defenses').over);
assert.ok(mn.votes.find(v => v.label === 'head-to-head').over);
assert.match(mn.lean, /^Leans Over/);
assert.equal(matchupNotes({ name: 'X Y', games: [], line: 1, opp: null, ranks: [], allows: 'x' }).lean, 'No clear lean');
console.log('matchup tests passed');

// game-winner model
import { phi, parseStandings, parseSchedule, gameNotes } from './games.js';
assert.ok(Math.abs(phi(0) - 0.5) < 1e-7);
assert.ok(Math.abs(phi(1) - 0.841345) < 1e-6 && Math.abs(phi(-1.96) - 0.025) < 1e-3);
const stE = (name, id, w, l, pf, pa, home, road) => ({ team: { displayName: name, id }, stats: [
  { type: 'wins', value: w }, { type: 'losses', value: l }, { type: 'pointsfor', value: pf }, { type: 'pointsagainst', value: pa },
  { type: 'total', displayValue: `${w}-${l}` }, { type: 'home', displayValue: home }, { type: 'road', displayValue: road }, { type: 'streak', displayValue: 'W2' }] });
const tbl = parseStandings({ children: [{ standings: { entries: [stE('Denver Nuggets', '7', 15, 5, 2400, 2200, '9-1', '6-4')] } },
  { standings: { entries: [stE('LA Clippers', '12', 8, 12, 2200, 2300, '5-5', '3-7'), stE('Empty Team', '1', 0, 0, 0, 0)] } }] });
assert.equal(tbl.length, 2); // team with no games skipped
const [den, lac] = tbl;
assert.deepEqual([den.ppg, den.opp, den.net, den.netRank, lac.oppRank], [120, 110, 10, 1, 2]);
const sched = parseSchedule({ events: [
  { date: '2026-12-01T02:00Z', competitions: [{ status: { type: { completed: true } }, competitors: [
    { homeAway: 'home', team: { displayName: 'Denver Nuggets' }, score: { value: 120 } }, { homeAway: 'away', team: { displayName: 'LA Clippers' }, score: { value: 100 } }] }] },
  { date: '2026-12-20T02:00Z', competitions: [{ status: { type: { completed: false } }, competitors: [] }] }] }, 'Denver Nuggets');
assert.deepEqual(sched, [{ date: '2026-12-01T02:00Z', opp: 'LA Clippers', home: true, pf: 120, pa: 100, won: true }]);
// model: home proj (120+115)/2+1.25 = 118.75, away (110+110)/2-1.25 = 108.75 -> margin 10, P(win)=phi(10/12)~0.80
const g = gameNotes({ sportKey: 'basketball_nba', H: den, A: lac, hSched: sched, aSched: [], when: new Date('2026-12-02T02:00Z'), market: { type: 'h2h', fair: 0.6 } });
assert.match(g.lean, /^Value on Nuggets \(model 80% vs market 60%\)/);
assert.ok(g.value);
assert.match(g.notes.find(n => n.startsWith('This season')), /Nuggets are 1-0 vs Clippers \(avg margin \+20\.0\)/);
assert.match(gameNotes({ sportKey: 'basketball_nba', H: den, A: lac, hSched: [], aSched: [], when: new Date(), market: { type: 'spreads', point: -14, fair: 0.5 } }).lean, /^Value on Clippers \+14/);
assert.match(gameNotes({ sportKey: 'basketball_nba', H: den, A: lac, hSched: [], aSched: [], when: new Date(), market: { type: 'totals', point: 227.5, fair: 0.5 } }).lean, /^Model agrees/);
console.log('game model tests passed');
