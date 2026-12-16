import test from "node:test";
import assert from "node:assert/strict";
import { fetchScores, reviewScores } from "../client/bankroll-scores.js";

const access = { token: "test", expires: Date.now() + 60000 };
const date = "2026-01-18";
const players = [
  { name: "Quarter Back", pos: "QB", team: "BUF", id: "q" },
  { name: "Wide Receiver", pos: "WR", team: "BUF", id: "w" },
  { name: "Seahawks Defense", pos: "DST", team: "SEA", id: "d" },
  { name: "Seahawks Kicking", pos: "K", team: "SEA", id: "k" },
];
function mock(calls, answer) {
  return async (url, options) => {
    const { method, params, id } = JSON.parse(options.body);
    if (method === "notifications/initialized") return new Response(null, { status: 202 });
    let result;
    if (method === "initialize") result = { protocolVersion: "2025-11-25" };
    else {
      calls.push(params.arguments);
      const table = answer(params.arguments.team);
      result = { structuredContent: Array.isArray(table) ? { players: table } : table };
    }
    return Response.json({ jsonrpc: "2.0", id, result });
  };
}
test("Fetch one NFL table per rostered team and stage only real points, preserving filled cells", async () => {
  const calls = [];
  const fetcher = mock(calls, (team) =>
    team === "BUF"
      ? [
          { player: "Quarter Back", team, pos: "QB", actual: 21.44 },
          { player: "Wide Receiver", team, pos: "WR", actual: 0 },
        ]
      : [{ player: "SEA DST", team, pos: "DST", actual: -3 }],
  );
  const progress = [];
  const preview = await fetchScores({
    access,
    date,
    slateId: "4567",
    players,
    fetcher,
    progress: (p) => progress.push(p.team),
  });
  assert.deepEqual(progress, ["BUF", "SEA"]);
  assert.deepEqual(
    calls,
    progress.map((team) => ({
      sport: "nfl",
      view: "players",
      team,
      date,
      slate_id: "4567",
      limit: 20,
    })),
  );
  assert.deepEqual(preview.scores, { q: 21.44, w: 0, d: -3 });
  assert.deepEqual(preview.unmatched, ["Seahawks Kicking"]);
  const current = { q: "0", w: "", d: "-3.00", k: 7 };
  assert.deepEqual(reviewScores(preview, current), { additions: { w: 0 }, changes: { q: 21.44 } });
  assert.deepEqual(current, { q: "0", w: "", d: "-3.00", k: 7 });
});

test("BankrollSZN players view uses LA for the Rams and reports only incomplete tables", async () => {
  const calls = [];
  const picks = ["LAR", "DEN", "BUF", "SEA", "SF"].map((team) => ({
    id: team,
    name: team + " Defense",
    pos: "DST",
    team,
  }));
  const fetcher = mock(calls, (team) => {
    const data = Array.from({ length: team === "BUF" ? 0 : 20 }, (_, i) => ({
      slate_id: "157848",
      player: i ? "Receiver " + i : team + " DST",
      team,
      pos: i ? "WR" : "DST",
      proj: 7,
      actual: i ? null : 1,
    }));
    return {
      sport: "nfl",
      date: "2026-12-13",
      view: "players",
      rows_total: team === "SEA" ? 21 : data.length,
      truncated_by_plan: team === "SF",
      data,
    };
  });
  const preview = await fetchScores({
    date: "2026-12-13",
    slateId: "157848",
    access,
    players: picks,
    fetcher,
  });
  assert.deepEqual(
    calls.map((c) => c.team),
    ["BUF", "DEN", "LA", "SEA", "SF"],
  );
  assert.deepEqual(preview.capped, ["SEA", "SF"]);
  assert.deepEqual(preview.scores, { LAR: 1, DEN: 1, SEA: 1, SF: 1 });
  assert.deepEqual(preview.unmatched, ["BUF Defense"]);
});

test("Validation, cancellation and failed team requests never expose a partial batch", async () => {
  const calls = [];
  const fetcher = mock(calls, (team) =>
    team === "BUF" ? [] : [{ team, pos: "WR", player: "Ineligible", proj_fpts: 30 }],
  );
  for (const bad of [
    { date: "2026-02-30" },
    { slateId: "-1" },
    { players: [] },
    { access: { ...access, expires: 1 } },
  ])
    await assert.rejects(fetchScores({ date, access, players, fetcher, ...bad }));
  assert.deepEqual(calls, []);
  const stop = new AbortController();
  await assert.rejects(
    fetchScores({
      date,
      access,
      players,
      fetcher,
      signal: stop.signal,
      progress: () => stop.abort(),
    }),
    { name: "AbortError" },
  );
  assert.deepEqual(calls, []);
  await assert.rejects(fetchScores({ date, access, players, fetcher }), /actual/);
  assert.equal(calls.length, 2);
});
