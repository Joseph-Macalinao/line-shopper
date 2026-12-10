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

// This season + last season of games for a player, by name.
export async function playerGames(sportKey, name, stats) {
  const { path } = PROPS[sportKey];
  const league = path.split('/')[1];
  const s = await getJson(`${ESPN}/search?query=${encodeURIComponent(name)}&type=player&limit=5`);
  // shortcut: takes the first same-league name match; two players with one name can mismatch.
  const p = s.items?.find(i => i.league === league);
  if (!p) throw new Error(`Couldn't find ${name} on ESPN`);
  const url = `${ESPN}/sports/${path}/athletes/${p.id}/gamelog`;
  const cur = await getJson(url);
  const season = +cur.filters?.find(f => f.name === 'season')?.value;
  const prev = season ? await getJson(`${url}?season=${season - 1}`).catch(() => null) : null;
  return [...gameValues(cur, stats), ...(prev ? gameValues(prev, stats) : [])];
}
