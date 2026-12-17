import { readPlayerTable } from "../shared/bankroll-results.mjs";
import { matchResults, selectionKey } from "../shared/import.mjs";
import { openResultsClient, rowLimit } from "./bankroll-mcp.js";

// The access object lives for one sign-in in one tab. Keep only validated
// score rows, never a token, full provider response, roster or tournament.
const sessions = new WeakMap();
const dailyLimit = 100;

function teamQueries({ date, slateId, players }) {
  return [...new Set(players.map((p) => p.team))].sort().map((team) => ({
    team,
    date,
    slateId,
    key: [date, slateId, team].join("/"),
  }));
}

export function scorePlan(options) {
  const state = sessions.get(options.access);
  const teams = teamQueries(options);
  return {
    total: teams.length,
    requests: teams.filter(({ key }) => !state?.tables.has(key)).length,
    remaining: state?.remaining ?? dailyLimit,
    reported: state?.reported ?? false,
    limit: state?.limit ?? dailyLimit,
  };
}

const count = (v) => Number.isSafeInteger(v) && v >= 0;

// The account can also be used outside this tab. The provider's usage report
// may reduce our budget even when this is Endzone's first call of the day.
function checkUsage(state, usage) {
  if (count(usage?.daily_limit)) state.limit = Math.min(usage.daily_limit, dailyLimit);
  const left = usage?.questions_left_today;
  const used = usage?.calls_today;
  if (count(left) || count(used)) state.reported = true;
  state.remaining = Math.min(
    state.remaining,
    count(left) ? left : state.limit,
    count(used) ? Math.max(0, state.limit - used) : state.limit,
  );
}

function requireBudget(state, requests) {
  if (requests > state.remaining)
    throw new Error(
      "Too few BankrollSZN requests left to finish. Use a results CSV or try after the daily reset.",
    );
}

function readTable(payload, query) {
  const { rows, slateId } = readPlayerTable(payload, query);
  if (query.position && rows.some((row) => row.pos !== query.position))
    throw new Error("BankrollSZN returned a different position. Check the slate.");
  // A full 20-row answer may still be a complete team.
  const capped =
    payload.truncated_by_plan === true ||
    (count(payload.rows_total) ? payload.rows_total > rows.length : rows.length >= rowLimit);
  return { rows, slateId, capped, positions: new Map() };
}

// A blank actual means BankrollSZN hasn't supplied a score. Only a missing
// selection in a truncated table warrants a narrower, host-initiated query.
function positionQueries(teams, tables, players) {
  const queries = [];
  for (const query of teams) {
    const table = tables.get(query.key);
    if (!table?.capped) continue;
    const present = new Set(table.rows.map(selectionKey));
    const needed = new Set();
    for (const pick of players) {
      if (pick.team !== query.team || table.positions.has(pick.pos)) continue;
      if (pick.pos === "K" || !present.has(selectionKey(pick))) needed.add(pick.pos);
    }
    // Keep follow-ups on the original draft group even if the default changes.
    for (const position of needed) queries.push({ ...query, position, slateId: table.slateId });
  }
  return queries;
}

function preview(teams, tables, players, season) {
  const rows = [];
  const capped = [];
  const empty = [];
  for (const { key, team } of teams) {
    const table = tables.get(key);
    if (table.capped) capped.push(team);
    else if (!table.rows.length) empty.push(team);
    for (const part of [table, ...table.positions.values()]) {
      // Kickers are summed as a unit. A partial list could omit another kicker.
      for (const row of part.rows) {
        if (!part.capped || row.pos !== "K") rows.push(row);
      }
    }
  }
  return {
    ...matchResults(rows, players, season),
    capped,
    empty,
    followUps: positionQueries(teams, tables, players).length,
  };
}

export async function fetchScores(options) {
  const {
    access,
    date,
    slateId,
    players,
    season,
    signal,
    progress,
    fetcher,
    mode = "teams",
  } = options;
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    !Number.isFinite(Date.parse(date)) ||
    new Date(date).toISOString().slice(0, 10) !== date
  )
    throw new Error("Choose the date of a completed NFL slate.");
  if (slateId && !/^\d{1,16}$/.test(slateId))
    throw new Error("Enter the numeric slate ID or leave it blank.");
  const teams = teamQueries(options);
  if (!teams.length) throw new Error("There are no eligible picks for this round.");
  if (!access || Date.now() >= access.expires)
    throw Object.assign(new Error("Reconnect BankrollSZN to read results."), { code: "reauth" });
  signal?.throwIfAborted();
  const state = sessions.get(access) ?? {
    tables: new Map(),
    limit: dailyLimit,
    remaining: dailyLimit,
  };
  sessions.set(access, state);
  const { tables } = state;
  const pending = teams.filter(({ key }) => !tables.has(key));
  let queries = pending;
  if (mode === "refresh") queries = teams;
  if (mode === "positions") {
    if (pending.length) throw new Error("Fetch team scores before checking positions.");
    queries = positionQueries(teams, tables, players);
  }
  if (!queries.length) return preview(teams, tables, players, season);
  requireBudget(state, queries.length);
  const client = await openResultsClient(access.token, { signal, fetcher });
  try {
    // A failed refresh must not silently mix old and new answers on retry.
    if (mode === "refresh") for (const { key } of teams) tables.delete(key);
    for (const [index, query] of queries.entries()) {
      requireBudget(state, queries.length - index);
      progress?.({ team: query.team, current: index + 1, total: queries.length });
      signal?.throwIfAborted();
      state.remaining--;
      const payload = await client.players(query);
      checkUsage(state, payload.usage);
      const table = readTable(payload, query);
      if (query.position) tables.get(query.key).positions.set(query.position, table);
      else tables.set(query.key, table);
    }
    signal?.throwIfAborted();
    return preview(teams, tables, players, season);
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
