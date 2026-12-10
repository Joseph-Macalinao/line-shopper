// Player prop matchup analysis from ESPN's public (keyless) stats API.
const ESPN = 'https://site.web.api.espn.com/apis/common/v3';

// Prop market -> ESPN gamelog stat names to sum.
export const PROPS = {
  basketball_nba: { path: 'basketball/nba', markets: {
    player_points: ['Points', ['points']],
    player_rebounds: ['Rebounds', ['totalRebounds']],
    player_assists: ['Assists', ['assists']],
    player_threes: ['3-pointers made', ['threePointFieldGoalsMade-threePointFieldGoalsAttempted']],
    player_points_rebounds_assists: ['Pts+Reb+Ast', ['points', 'totalRebounds', 'assists']],
  } },
  americanfootball_nfl: { path: 'football/nfl', markets: {
    player_pass_yds: ['Passing yards', ['passingYards']],
    player_pass_tds: ['Passing TDs', ['passingTouchdowns']],
    player_rush_yds: ['Rushing yards', ['rushingYards']],
    player_receptions: ['Receptions', ['receptions']],
    player_reception_yds: ['Receiving yards', ['receivingYards']],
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

async function getJson(url) {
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
