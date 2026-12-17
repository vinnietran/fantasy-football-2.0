import Papa from "papaparse";
import { kickerNames, kickerSeason } from "./kickers.mjs";

const teamAliases = new Map(
  Object.entries({
    ARZ: "ARI",
    BLT: "BAL",
    CLV: "CLE",
    GNB: "GB",
    HST: "HOU",
    JAC: "JAX",
    KAN: "KC",
    LA: "LAR",
    LVR: "LV",
    NOR: "NO",
    NWE: "NE",
    SFO: "SF",
    TAM: "TB",
    WSH: "WAS",
    WFT: "WAS",
  }),
);
const positionAliases = new Map(
  Object.entries({
    D: "DST",
    DEF: "DST",
    DEFENSE: "DST",
    PK: "K",
    KICKER: "K",
  }),
);

export function teamCode(team) {
  const club = team.trim().toUpperCase();
  return teamAliases.get(club) ?? club;
}

export function positionCode(pos) {
  const code = pos.toUpperCase().replace(/[^A-Z]/g, "");
  return positionAliases.get(code) ?? code;
}

export function selectionKey({ name, team, pos }) {
  const position = positionCode(pos);
  const unit = position === "K" || position === "DST";
  return `${teamCode(team)}:${position}:${unit ? "" : nameKey(name)}`;
}

function nameKey(name) {
  return name
    .normalize("NFKD")
    .toLowerCase()
    .replace(/\./g, "")
    .replace(/[\s,]+(?:jr|sr|ii|iii|iv|v)\s*$/, "")
    .replace(/[^a-z0-9]/g, "");
}

// Names are lookup hints only. A game-day K/PK row for a replacement always
// belongs to the team in the results, even if he signed after roster lock.
export function rosteredKickers(team, season) {
  return Number(season) === kickerSeason ? (kickerNames[teamCode(team)] ?? []) : [];
}

export function mappedKicker(team, name, season) {
  const key = nameKey(name);
  return rosteredKickers(team, season).find((candidate) => nameKey(candidate) === key);
}

function readResults(text, season) {
  if (typeof text !== "string") throw new Error("Choose a BankrollSZN results CSV.");
  const { data, errors } = Papa.parse(text, { delimiter: ",", skipEmptyLines: "greedy" });
  if (errors.length) throw new Error(`Invalid results CSV. ${errors[0].message}`);
  const [header, ...rows] = data;
  const columns = (header ?? []).map((cell) => cell.trim().toLowerCase());
  const required = ["player", "team", "pos", "actual_fpts"];
  if (required.some((key) => columns.filter((col) => col === key).length !== 1)) {
    throw new Error(
      `Choose a BankrollSZN results CSV with one column each for ${required.join(", ")}.`,
    );
  }
  if (!rows.length) throw new Error("The results CSV has no player rows.");
  const [name, team, pos, actual] = required.map((key) => columns.indexOf(key));
  const dnp = columns.indexOf("dnp");
  return rows.map((row, index) => {
    if (row.length !== columns.length) {
      throw new Error(`Invalid CSV row ${index + 2}. Expected ${columns.length} columns.`);
    }
    const club = row[team].trim();
    const player = row[name].trim();
    return {
      name: player,
      team: club,
      pos: row[pos].trim() || (mappedKicker(club, player, season) ? "K" : ""),
      dnp: dnp >= 0 && /^(true|1)$/i.test(row[dnp].trim()),
      actual: row[actual].trim(),
    };
  });
}

// A blank means the source has no score. Only an explicit zero scores zero.
export function actualCents(value) {
  if (value === "" || value === null) return null;
  if (!/^[+-]?(?:\d+|\d*\.\d{1,2}0*)$/.test(value)) return NaN;
  const cents = Math.round(Number(value) * 100);
  return Number.isSafeInteger(cents) ? cents : NaN;
}

// A team can use multiple kickers. Count each once, and never mix a team
// total with individual kicker rows or publish a partial combined total.
function resolveRows(rows, kicking, season, contributors) {
  const totals = new Map();
  for (const { team, name, actual, dnp } of rows) {
    const points = actualCents(actual);
    // An explicitly inactive starter should not hide a replacement's score.
    // A blank without that designation is still unresolved.
    if (kicking && dnp && points === null) continue;
    const teamRow =
      teamCode(name) === teamCode(team) || /(?:^|\s)(?:k|pk|kicker|kickers|kicking)$/i.test(name);
    const individual = kicking && !teamRow;
    const kicker = individual ? (mappedKicker(team, name, season) ?? name) : "";
    const identity = nameKey(kicker);
    if (totals.has(identity) && points !== totals.get(identity)) return NaN;
    if (identity && !totals.has(identity) && Number.isSafeInteger(points))
      contributors.push({ name: kicker, points: points / 100 });
    totals.set(identity, points);
  }
  if (!totals.size) return null;
  if (totals.size > 1 && totals.has("")) return NaN;
  const values = [...totals.values()];
  if (values.some(Number.isNaN)) return NaN;
  if (values.includes(null)) return null;
  return values.reduce((sum, value) => sum + value, 0) / 100;
}

export function parseResults(text, players, season) {
  return matchResults(readResults(text, season), players, season);
}

export function matchResults(rows, players, season) {
  // Multiple lineups can share a pick. Match each distinct selection once.
  const selections = new Map();
  for (const player of new Map(players.map((p) => [p.id, p])).values()) {
    const key = selectionKey(player);
    if (!selections.has(key)) selections.set(key, { picks: [], rows: [] });
    selections.get(key).picks.push(player);
  }
  for (const row of rows) {
    selections.get(selectionKey(row))?.rows.push(row);
  }

  const scores = [];
  const kickers = [];
  const unmatched = [];
  const missing = [];
  const conflicts = [];
  for (const { picks, rows } of selections.values()) {
    if (!rows.length || picks.length > 1) {
      const list = rows.length ? conflicts : unmatched;
      list.push(...picks.map((p) => p.name));
      continue;
    }
    const [player] = picks;
    const contributors = [];
    const points = resolveRows(rows, player.pos === "K", season, contributors);
    if (Number.isNaN(points)) conflicts.push(player.name);
    else if (points === null) missing.push(player.name);
    else {
      scores.push([player.id, points]);
      if (contributors.length) kickers.push([player.id, contributors]);
    }
  }
  return {
    scores: Object.fromEntries(scores),
    unmatched,
    missing,
    conflicts,
    ...(kickers.length && { kickers: Object.fromEntries(kickers) }),
  };
}
