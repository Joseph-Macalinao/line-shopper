// Player prop matchup analysis from ESPN's public (keyless) stats API.
const ESPN = 'https://site.web.api.espn.com/apis/common/v3';

// Prop market -> [label, ESPN gamelog stats to sum, [team-stats category, stat, divide by games?], what the defense allows].
export const PROPS = {
  // hfa: home edge in points; sd/sdTotal: typical miss of a margin/total projection (for win and cover chances).
  basketball_nba: { path: 'basketball/nba', hfa: 2.5, sd: 12, sdTotal: 18, markets: {
    player_points: ['Points', ['points'], ['offensive', 'avgPoints'], 'points'],
    player_rebounds: ['Rebounds', ['totalRebounds'], ['general', 'avgRebounds'], 'rebounds'],
    player_assists: ['Assists', ['assists'], ['offensive', 'avgAssists'], 'assists'],
    player_threes: ['3-pointers made', ['threePointFieldGoalsMade-threePointFieldGoalsAttempted'], ['offensive', 'avgThreePointFieldGoalsMade'], '3-pointers'],
    player_points_rebounds_assists: ['Pts+Reb+Ast', ['points', 'totalRebounds', 'assists'], ['offensive', 'avgPoints'], 'points'],
  } },
  americanfootball_nfl: { path: 'football/nfl', hfa: 1.5, sd: 13.5, sdTotal: 13, markets: {
    player_pass_yds: ['Passing yards', ['passingYards'], ['passing', 'netPassingYardsPerGame'], 'passing yards'],
    player_pass_tds: ['Passing TDs', ['passingTouchdowns'], ['passing', 'passingTouchdowns', true], 'passing TDs'],
    player_rush_yds: ['Rushing yards', ['rushingYards'], ['rushing', 'rushingYardsPerGame'], 'rushing yards'],
    player_receptions: ['Receptions', ['receptions'], ['receiving', 'receptions', true], 'receptions'],
    player_reception_yds: ['Receiving yards', ['receivingYards'], ['receiving', 'receivingYardsPerGame'], 'receiving yards'],
  } },
};

// Gamelog JSON -> [{date, opp, value}] newest first, regular season + playoffs only.
export function gameValues(log, stats) {
  const idx = stats.map(s => log.names?.indexOf(s) ?? -1);
  if (idx.includes(-1)) return []; // player doesn't record this stat
  const out = [];
  for (const st of log.seasonTypes ?? []) {
    if (/preseason/i.test(st.displayName)) continue;
    for (const c of st.categories) if (c.type === 'event') for (const g of c.events) {
      const e = log.events[g.eventId];
      const value = idx.reduce((s, i) => s + parseFloat(g.stats[i]), 0); // parseFloat("5-7") = 5 made
      if (e && !Number.isNaN(value)) out.push({ date: e.gameDate, opp: e.opponent?.displayName, value });
    }
  }
  return out.sort((a, b) => b.date.localeCompare(a.date));
}

// {n, avg, over} for games vs a prop line, or null if no games.
export const summarize = (games, line) => games.length
  ? { n: games.length, avg: games.reduce((s, g) => s + g.value, 0) / games.length, over: games.filter(g => g.value > line).length }
  : null;

export async function getJson(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`ESPN error ${r.status}`);
  return r.json();
}

// Feeds name teams differently ("LA Clippers" vs "Los Angeles Clippers"); nicknames are unique per league.
export const sameTeam = (a, b) => !!a && !!b && a.split(' ').at(-1) === b.split(' ').at(-1);

const bookCount = lines => lines.reduce((s, l) => s + l.all.length, 0);

// Map(player -> prop lines) -> [[team, players]] for both teams then [null, unmatched].
// Each player's lines are grouped by point, the one most books post (main line) first;
// players are sorted by main line, biggest first: a bigger line means a bigger role in that stat.
export function rankByTeam(byPlayer, teams, teamOf) {
  const players = [...byPlayer].map(([name, ls]) => ({
    name, team: teamOf(name),
    lines: [...Map.groupBy(ls, l => l.point).values()].sort((a, b) => bookCount(b) - bookCount(a)),
  }));
  return [...teams, null].map(t => [t, players
    .filter(p => (t ? sameTeam(t, p.team) : !teams.some(x => sameTeam(x, p.team))))
    .sort((a, b) => b.lines[0][0].point - a.lines[0][0].point)]);
}

// ESPN {id, team} for a player name; prefers the same-name player on one of tonight's teams.
export async function findPlayer(sportKey, name, teams) {
  const league = PROPS[sportKey].path.split('/')[1];
  const s = await getJson(`${ESPN}/search?query=${encodeURIComponent(name)}&type=player&limit=5`);
  const hits = (s.items ?? []).filter(i => i.league === league)
    .map(i => ({ id: i.id, team: i.teamRelationships?.find(t => t.type === 'team')?.displayName ?? null }));
  return hits.find(h => teams.some(t => sameTeam(t, h.team))) ?? hits[0] ?? null;
}

// This season + last season of games for an ESPN player id.
export async function playerGames(sportKey, id, stats) {
  const url = `${ESPN}/sports/${PROPS[sportKey].path}/athletes/${id}/gamelog`;
  const cur = await getJson(url);
  const season = +cur.filters?.find(f => f.name === 'season')?.value;
  const prev = season ? await getJson(`${url}?season=${season - 1}`).catch(() => null) : null;
  return [...gameValues(cur, stats), ...(prev ? gameValues(prev, stats) : [])];
}

// Team-stats JSON (view=opponent) -> what each team allows per game, rank 1 = allows the fewest (toughest).
export function defenseRanks(bt, [cat, stat, perGame]) {
  const meta = name => bt.categories.find(c => c.name === name && c.names);
  const i = meta(cat)?.names.indexOf(stat) ?? -1, gi = meta('general')?.names.indexOf('gamesPlayed') ?? -1;
  if (i < 0) return [];
  const rows = bt.teams.map(t => {
    const opp = t.categories.find(c => c.name === cat && c.displayName.startsWith('Opponent'));
    const gp = t.categories.find(c => c.name === 'general')?.values[gi];
    return { team: t.team.displayName, value: opp?.values[i] / (perGame ? gp : 1) };
  }).filter(r => Number.isFinite(r.value)).sort((a, b) => a.value - b.value);
  return rows.map((r, k) => ({ ...r, rank: k + 1, of: rows.length }));
}

const defCache = new Map();
export function teamDefense(sportKey) {
  if (!defCache.has(sportKey)) defCache.set(sportKey, getJson(`${ESPN}/sports/${PROPS[sportKey].path}/statistics/byteam?view=opponent&limit=50`)
    .catch(e => { defCache.delete(sportKey); throw e; }));
  return defCache.get(sportKey);
}

const ordinal = n => n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
const nick = team => team.split(' ').at(-1);
const lastName = name => name.split(' ').filter(w => !/^(jr|sr|ii|iii|iv)\.?$/i.test(w)).at(-1);
const tierOf = r => (!r ? null : r.rank <= r.of / 3 ? 'tough' : r.rank > (r.of * 2) / 3 ? 'soft' : 'average');

// Plain-English matchup read + lean. games newest first; ranks from defenseRanks.
// shortcut: past games are tiered by each opponent's *current* defensive rank, not its rank at the time.
export function matchupNotes({ name, games, line, opp, ranks, allows }) {
  const who = lastName(name), notes = [], votes = [];
  const avg = gs => gs.reduce((s, g) => s + g.value, 0) / gs.length;
  const over = gs => gs.filter(g => g.value > line).length;
  const vote = (a, label) => votes.push({ over: a > line, label });
  const d = opp && ranks.find(r => sameTeam(r.team, opp)), tier = tierOf(d);
  if (d) notes.push(`The ${nick(opp)} allow ${d.value.toFixed(1)} ${allows} per game (${ordinal(d.rank)} fewest of ${d.of}), a${tier === 'average' ? 'n' : ''} ${tier} matchup.`);
  const byTier = t => games.filter(g => tierOf(ranks.find(r => sameTeam(r.team, g.opp))) === t);
  const tough = byTier('tough'), soft = byTier('soft');
  if (tough.length >= 3 && soft.length >= 3)
    notes.push(`Against tough ${allows} defenses ${who} averages ${avg(tough).toFixed(1)} (over ${line} in ${over(tough)}/${tough.length}); against soft ones, ${avg(soft).toFixed(1)} (${over(soft)}/${soft.length}).`);
  const same = tier === 'tough' ? tough : tier === 'soft' ? soft : [];
  if (same.length >= 3) vote(avg(same), `vs ${tier} defenses`);
  const vs = opp ? games.filter(g => sameTeam(g.opp, opp)) : [];
  if (vs.length >= 2) {
    notes.push(`In ${vs.length} games vs the ${nick(opp)} ${who} averages ${avg(vs).toFixed(1)}, ${avg(vs) > line ? 'above' : 'below'} the ${line} line.`);
    vote(avg(vs), 'head-to-head');
  }
  if (games.length >= 10) {
    const a5 = avg(games.slice(0, 5)), all = avg(games);
    if (Math.abs(a5 - all) > all * 0.08) notes.push(`Trending ${a5 > all ? 'up' : 'down'}: ${a5.toFixed(1)} over the last 5 vs ${all.toFixed(1)} across two seasons.`);
    vote(avg(games.slice(0, 10)), 'last 10');
  }
  const n = votes.filter(v => v.over).length;
  const lean = !votes.length || n * 2 === votes.length ? 'No clear lean'
    : n * 2 > votes.length ? `Leans Over (${n} of ${votes.length} signals)` : `Leans Under (${votes.length - n} of ${votes.length} signals)`;
  return { notes, lean, votes };
}
