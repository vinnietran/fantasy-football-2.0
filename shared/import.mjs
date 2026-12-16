import Papa from "papaparse";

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

function readResults(text) {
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
  return rows.map((row, index) => {
    if (row.length !== columns.length) {
      throw new Error(`Invalid CSV row ${index + 2}. Expected ${columns.length} columns.`);
    }
    return {
      name: row[name].trim(),
      team: row[team].trim(),
      pos: row[pos].trim(),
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
function resolveRows(rows, kicking) {
  const totals = new Map();
  for (const { name, actual } of rows) {
    const teamRow = /(?:^|\s)(?:k|pk|kicker|kickers|kicking)$/i.test(name);
    const identity = kicking && !teamRow ? nameKey(name) : "";
    const points = actualCents(actual);
    if (totals.has(identity) && points !== totals.get(identity)) return NaN;
    totals.set(identity, points);
  }
  if (totals.size > 1 && totals.has("")) return NaN;
  const values = [...totals.values()];
  if (values.some(Number.isNaN)) return NaN;
  if (values.includes(null)) return null;
  return values.reduce((sum, value) => sum + value, 0) / 100;
}

export function parseResults(text, players) {
  return matchResults(readResults(text), players);
}

export function matchResults(rows, players) {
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
    const points = resolveRows(rows, player.pos === "K");
    if (Number.isNaN(points)) conflicts.push(player.name);
    else if (points === null) missing.push(player.name);
    else scores.push([player.id, points]);
  }
  return { scores: Object.fromEntries(scores), unmatched, missing, conflicts };
}
