import { skillPlayers } from "./players.mjs";
export { rosterSeason, rosterWeek } from "./players.mjs";

export const clubs = [
  { id: "ARI", name: "Arizona Cardinals", color: "#97233f" },
  { id: "ATL", name: "Atlanta Falcons", color: "#a71930" },
  { id: "BAL", name: "Baltimore Ravens", color: "#241773" },
  { id: "BUF", name: "Buffalo Bills", color: "#00338d" },
  { id: "CAR", name: "Carolina Panthers", color: "#0085ca" },
  { id: "CHI", name: "Chicago Bears", color: "#0b162a" },
  { id: "CIN", name: "Cincinnati Bengals", color: "#fb4f14" },
  { id: "CLE", name: "Cleveland Browns", color: "#311d00" },
  { id: "DAL", name: "Dallas Cowboys", color: "#003594" },
  { id: "DEN", name: "Denver Broncos", color: "#fb4f14" },
  { id: "DET", name: "Detroit Lions", color: "#0076b6" },
  { id: "GB", name: "Green Bay Packers", color: "#203731" },
  { id: "HOU", name: "Houston Texans", color: "#03202f" },
  { id: "IND", name: "Indianapolis Colts", color: "#002c5f" },
  { id: "JAX", name: "Jacksonville Jaguars", color: "#006778" },
  { id: "KC", name: "Kansas City Chiefs", color: "#e31837" },
  { id: "LAC", name: "Los Angeles Chargers", color: "#0080c6" },
  { id: "LAR", name: "Los Angeles Rams", color: "#003594" },
  { id: "LV", name: "Las Vegas Raiders", color: "#191919" },
  { id: "MIA", name: "Miami Dolphins", color: "#008e97" },
  { id: "MIN", name: "Minnesota Vikings", color: "#4f2683" },
  { id: "NE", name: "New England Patriots", color: "#002244" },
  { id: "NO", name: "New Orleans Saints", color: "#a68b55" },
  { id: "NYG", name: "New York Giants", color: "#0b2265" },
  { id: "NYJ", name: "New York Jets", color: "#125740" },
  { id: "PHI", name: "Philadelphia Eagles", color: "#004c54" },
  { id: "PIT", name: "Pittsburgh Steelers", color: "#101820" },
  { id: "SEA", name: "Seattle Seahawks", color: "#002244" },
  { id: "SF", name: "San Francisco 49ers", color: "#aa0000" },
  { id: "TB", name: "Tampa Bay Buccaneers", color: "#d50a0a" },
  { id: "TEN", name: "Tennessee Titans", color: "#0c2340" },
  { id: "WAS", name: "Washington Commanders", color: "#5a1414" },
];

export const positions = ["QB", "RB", "WR", "TE", "FLEX", "K", "DST"];
export const defaultSlots = [
  "QB",
  "QB",
  "RB",
  "RB",
  "WR",
  "WR",
  "WR",
  "TE",
  "TE",
  "FLEX",
  "FLEX",
  "FLEX",
  "K",
  "DST",
];

export const players = [
  ...skillPlayers,
  ...clubs.flatMap(({ id: team, name }) => {
    const nickname = name.split(" ").pop();
    return [
      { id: `${team}-K`, name: `${nickname} Kicking`, team, pos: "K" },
      { id: `${team}-DST`, name: `${nickname} Defense`, team, pos: "DST" },
    ];
  }),
];

const clubIds = new Set(clubs.map((club) => club.id));

export function eligible(slot, player) {
  if (slot === "FLEX") return ["RB", "WR", "TE"].includes(player?.pos);
  return positions.includes(slot) && player?.pos === slot;
}

export function validateConfig(config) {
  const { slots, teams } = config ?? {};
  if (
    !Array.isArray(slots) ||
    slots.length !== 14 ||
    [...slots].some((slot) => !positions.includes(slot))
  ) {
    return "Choose 14 roster slots using the available positions.";
  }
  if (
    !Array.isArray(teams) ||
    teams.length !== 14 ||
    new Set(teams).size !== 14 ||
    [...teams].some((team) => !clubIds.has(team))
  ) {
    return "Choose 14 different NFL playoff teams.";
  }
  return "";
}

export function validateRoster(config, picks) {
  const error = validateConfig(config);
  if (error) return error;
  if (!Array.isArray(picks) || picks.length !== config.slots.length) {
    return "Fill every roster slot.";
  }
  // Keep the tournament's original team assignments when the catalog refreshes.
  const byId = new Map((config.players ?? players).map((player) => [player.id, player]));
  const used = new Set();
  for (const [index, id] of picks.entries()) {
    const player = byId.get(id);
    const slot = config.slots[index];
    if (!player) return `Choose a valid ${slot} selection for slot ${index + 1}.`;
    if (!eligible(slot, player)) return `${player.name} is not eligible for ${slot}.`;
    if (!config.teams.includes(player.team)) return `${player.team} is outside this playoff field.`;
    if (used.has(player.team)) return `Choose only one pick from ${player.team}.`;
    used.add(player.team);
  }
  return "";
}
