import test from "node:test";
import assert from "node:assert/strict";
import { fetchScores, reviewScores, scorePlan } from "../client/bankroll-scores.js";
import { kickerNames, kickerSeason } from "../shared/kickers.mjs";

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
      const table = answer(params.arguments.team, params.arguments.position);
      if (table instanceof Response) return table;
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

test("reuse checked teams within this connection and slate, rematching current picks", async () => {
  const calls = [];
  const fetcher = mock(calls, (team) =>
    team === "BUF"
      ? [
          { player: "Quarter Back", team, pos: "QB", actual: 21 },
          { player: "Wide Receiver", team, pos: "WR", actual: calls.length },
        ]
      : [],
  );
  const options = { access: { ...access }, date, players: [players[0]], fetcher };
  assert.equal(scorePlan(options).requests, 1);
  await fetchScores(options);
  const more = { ...options, players: [...players, players[1]] };
  assert.equal(scorePlan(more).requests, 1);
  const result = await fetchScores(more);
  assert.deepEqual(result.scores, { q: 21, w: 1 });
  assert.deepEqual(result.empty, ["SEA"]);
  assert.equal(result.followUps, 0);
  assert.equal(scorePlan(more).requests, 0);
  const offline = async () => {
    throw new Error("Unexpected network call");
  };
  assert.deepEqual(await fetchScores({ ...more, fetcher: offline }), result);
  assert.equal(scorePlan({ ...more, slateId: "11" }).requests, 2);
  assert.equal(scorePlan({ ...more, date: "2026-01-25" }).requests, 2);
  assert.equal(scorePlan({ ...more, access: { ...access } }).requests, 2);
  const refreshed = await fetchScores({ ...more, mode: "refresh" });
  assert.equal(refreshed.scores.w, 3);
  assert.deepEqual(
    calls.map((c) => c.team),
    ["BUF", "SEA", "BUF", "SEA"],
  );
});

test("only check missing positions on capped teams once and never import a partial kicking total", async () => {
  const calls = [];
  const fetcher = mock(calls, (team, position) => {
    if (position === "WR")
      return [
        { player: "Wide Receiver", team, pos: "WR", actual: 0 },
        { player: "Other Receiver", team, pos: "WR", actual: 10.2 },
      ];
    if (position === "K")
      return [
        { player: "Kicker A", team, pos: "K", actual: 7 },
        { player: "Kicker B", team, pos: "K", actual: 2 },
      ];
    return {
      truncated_by_plan: true,
      data:
        team === "BUF"
          ? [{ player: "Quarter Back", team, pos: "QB", actual: null }]
          : [
              { player: "Kicker A", team, pos: "K", actual: 7 },
              { player: "SEA DST", team, pos: "DST", actual: -1 },
            ],
    };
  });
  const options = {
    access: { ...access },
    date,
    players: [...players, { ...players[1], id: "w2", name: "Other Receiver" }],
    fetcher,
  };
  const first = await fetchScores(options);
  assert.deepEqual(first.scores, { d: -1 });
  assert.equal(first.followUps, 2);
  assert.equal(calls.length, 2);
  const complete = await fetchScores({ ...options, mode: "positions" });
  assert.equal(complete.followUps, 0);
  assert.deepEqual(complete.scores, { d: -1, w: 0, w2: 10.2, k: 9 });
  assert.deepEqual(complete.missing, ["Quarter Back"]);
  assert.deepEqual(await fetchScores({ ...options, mode: "positions" }), complete);
  assert.deepEqual(
    calls.slice(2).map(({ team, position }) => [team, position]),
    [
      ["BUF", "WR"],
      ["SEA", "K"],
    ],
  );
});

test("a team pick follows the rostered kicker and replacements using only the existing team request", async () => {
  const calls = [];
  const kicker = players.find((p) => p.pos === "K");
  const original = kickerNames.SEA[0];
  const options = {
    access: { ...access },
    season: kickerSeason,
    date: kickerSeason + 1 + "-01-17",
    players: [kicker, kicker],
    fetcher: mock(calls, (team) => [
      { team, player: original, actual: 3, proj: 9 },
      { team, player: "New Signing", pos: "PK", actual: 4 },
      { team, player: "New Signing", pos: "K", actual: 4 },
    ]),
  };
  const result = await fetchScores(options);
  assert.deepEqual(result.scores, { k: 7 });
  assert.deepEqual(result.kickers.k, [
    { name: original, points: 3 },
    { name: "New Signing", points: 4 },
  ]);
  assert.equal(result.followUps, 0);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].team, "SEA");
  assert.equal(calls[0].player, undefined);
  const next = await fetchScores({
    ...options,
    date: kickerSeason + 1 + "-01-24",
    fetcher: mock(calls, (team) => [{ team, player: "New Signing", pos: "K", actual: 11 }]),
  });
  assert.deepEqual(next.scores, { k: 11 });
  assert.deepEqual(await fetchScores(options), result);
  assert.equal(calls.length, 2);
});

test("do not spend further requests if the account lacks enough calls for the batch", async () => {
  for (const usage of [
    { questions_left_today: 0 },
    { daily_limit: 100, calls_today: 100 },
    { questions_left_today: 4, calls_today: 100 },
  ]) {
    const calls = [];
    const options = {
      access: { ...access },
      date,
      players,
      fetcher: mock(calls, () => ({ data: [], usage })),
    };
    await assert.rejects(fetchScores(options), /Too few/);
    assert.equal(scorePlan(options).remaining, 0);
    assert.equal(scorePlan(options).requests, 1);
    await assert.rejects(fetchScores(options), /Too few/);
    assert.equal(calls.length, 1);
    const saved = { ...options, players: players.slice(0, 2) };
    assert.deepEqual((await fetchScores(saved)).empty, ["BUF"]);
    await assert.rejects(fetchScores({ ...saved, mode: "refresh" }), /Too few/);
    assert.equal(calls.length, 1);
  }
});

test("budget includes follow-ups and still allows a completed preview on the last call", async () => {
  const calls = [];
  const options = {
    date,
    players,
    access: { ...access },
    fetcher: mock(calls, () => ({
      data: [],
      truncated_by_plan: true,
      usage: { daily_limit: 100, questions_left_today: 2 - calls.length },
    })),
  };
  const result = await fetchScores(options);
  assert.equal(result.followUps, 4);
  assert.equal(scorePlan(options).remaining, 0);
  await assert.rejects(fetchScores({ ...options, mode: "positions" }), /Too few/);
  assert.deepEqual(await fetchScores(options), result);
  assert.equal(calls.length, 2);
});

test("stop at a 429 and resume on host retry without re-fetching successful teams", async () => {
  const calls = [];
  const options = {
    date,
    players,
    access: { ...access },
    fetcher: mock(calls, () => (calls.length === 2 ? new Response(null, { status: 429 }) : [])),
  };
  await assert.rejects(fetchScores(options), { code: "rate_limit" });
  assert.equal(scorePlan(options).requests, 1);
  assert.equal(calls.length, 2);
  await fetchScores(options);
  assert.deepEqual(
    calls.map((c) => c.team),
    ["BUF", "SEA", "SEA"],
  );
});

test("reject follow-ups for a different slate or position without corrupting saved scores", async () => {
  const calls = [];
  const options = {
    date,
    access: { ...access },
    players: players.slice(0, 2),
    fetcher: mock(calls, (team, position) => {
      if (!position)
        return {
          slate_id: "555",
          rows_total: 21,
          data: [{ player: "Quarter Back", pos: "QB", actual: 15, team }],
        };
      return {
        slate_id: calls.length === 2 ? "777" : "555",
        data: [{ player: "Wide Receiver", team, pos: "TE", actual: 4 }],
      };
    }),
  };
  const original = await fetchScores(options);
  assert.equal(original.followUps, 1);
  await assert.rejects(fetchScores({ ...options, mode: "positions" }), /wrong slate/);
  assert.equal(calls[1].slate_id, "555");
  await assert.rejects(fetchScores({ ...options, mode: "positions" }), /different position/);
  assert.deepEqual(await fetchScores(options), original);
});

test("cap this connection at 100 requests if usage metadata is unavailable", async () => {
  const calls = [];
  const options = { date, access: { ...access }, players, fetcher: mock(calls, () => []) };
  for (let i = 0; i < 50; i++) await fetchScores({ ...options, slateId: String(i) });
  assert.equal(scorePlan(options).remaining, 0);
  await assert.rejects(fetchScores(options), /Too few/);
  assert.equal(calls.length, 100);
});
