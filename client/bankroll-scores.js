import { readPlayerRows } from "../shared/bankroll-results.mjs";
import { matchResults } from "../shared/import.mjs";
import { openResultsClient } from "./bankroll-mcp.js";

// Request each selected club once. A single league-wide request can return
// just the first 20 players. No identities, rosters or payment data are sent.
export async function fetchScores({ access, date, slateId, players, signal, progress, fetcher }) {
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    !Number.isFinite(Date.parse(date)) ||
    new Date(date).toISOString().slice(0, 10) !== date
  )
    throw new Error("Choose the date of a completed NFL slate.");
  if (slateId && !/^\d{1,16}$/.test(slateId))
    throw new Error("Enter the numeric slate ID or leave it blank.");
  const teams = [...new Set(players.map((p) => p.team))].sort();
  if (!teams.length) throw new Error("There are no eligible picks for this round.");
  if (!access || Date.now() >= access.expires)
    throw Object.assign(new Error("Reconnect BankrollSZN to read results."), { code: "reauth" });
  const client = await openResultsClient(access.token, { signal, fetcher });
  const rows = [];
  const capped = [];
  try {
    for (const [index, team] of teams.entries()) {
      signal?.throwIfAborted();
      progress?.({ team, current: index + 1, total: teams.length });
      const query = { team, date, slateId };
      const payload = await client.players(query);
      const results = readPlayerRows(payload, query);
      // A complete club can have exactly 20 rows. Prefer the provider's
      // filtered total and only infer truncation when that count is absent.
      const incomplete = Number.isSafeInteger(payload.rows_total)
        ? payload.rows_total > results.length
        : results.length >= 20;
      if (payload.truncated_by_plan === true || incomplete) capped.push(team);
      rows.push(...results);
    }
    signal?.throwIfAborted();
    return { ...matchResults(rows, players), capped };
  } finally {
    void client.close();
  }
}

export function reviewScores(result, points) {
  const additions = {};
  const changes = {};
  for (const [id, score] of Object.entries(result.scores)) {
    if (points[id] == null || points[id] === "") additions[id] = score;
    else if (Number(points[id]) !== score) changes[id] = score;
  }
  return { additions, changes };
}
