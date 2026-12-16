import assert from "node:assert/strict";
import test from "node:test";
import { standings } from "../client/model.js";

function tournament(scores = {}) {
  return {
    locked: true,
    teams: ["BUF", "SEA", "CAR", "LAR"],
    pool: [
      { id: "qb", name: "Quarterback", team: "BUF", pos: "QB" },
      { id: "k", name: "Kicking", team: "SEA", pos: "K" },
      { id: "dst", name: "Defense", team: "CAR", pos: "DST" },
      { id: "rb", name: "Running Back", team: "LAR", pos: "RB" },
      { id: "unused", name: "Unselected", team: "BUF", pos: "TE" },
      { id: "outside", name: "Outside field", team: "MIA", pos: "WR" },
    ],
    members: [
      { teamName: "Beta", picks: ["qb", "k"] },
      { teamName: "Alpha", picks: ["dst"] },
      { teamName: "Gamma", picks: ["rb"] },
    ],
    scores,
    eliminations: {},
  };
}

const teamRanks = (rows) => rows.map((row) => [row.teamName, row.rank]);
const playerRanks = (rows) => rows.map((row) => [row.id, row.rank]);

test("rounds to cents before summing and assigns shared ranks with a gap", () => {
  const t = tournament({
    wildcard: { qb: 0.1, k: 0.2, dst: 0.3, rb: 0.29 },
    divisional: { qb: 35.88, dst: 35.88, rb: 35.88 },
  });
  const { teams, athletes } = standings(t);
  assert.deepEqual(
    teams.map((m) => m.points.overall),
    [3618, 3618, 3617],
  );
  assert.deepEqual(teamRanks(teams), [
    ["Alpha", 1],
    ["Beta", 1],
    ["Gamma", 3],
  ]);
  assert.deepEqual(playerRanks(standings(t, "divisional").athletes), [
    ["dst", 1],
    ["qb", 1],
    ["rb", 1],
    ["k", null],
  ]);
  assert.equal(athletes.find((a) => a.id === "rb").points.wildcard, 29);
});

test("a round filter reranks both lists without changing the cumulative scores", () => {
  const t = tournament({
    wildcard: { qb: 4, k: 3, dst: 10, rb: 1 },
    divisional: { qb: 11, k: 2, dst: 0, rb: 9 },
  });
  const wc = standings(t, "wildcard");
  const div = standings(t, "divisional");
  assert.deepEqual(teamRanks(wc.teams), [
    ["Alpha", 1],
    ["Beta", 2],
    ["Gamma", 3],
  ]);
  assert.deepEqual(teamRanks(div.teams), [
    ["Beta", 1],
    ["Gamma", 2],
    ["Alpha", 3],
  ]);
  assert.deepEqual(playerRanks(wc.athletes), [
    ["dst", 1],
    ["qb", 2],
    ["k", 3],
    ["rb", 4],
  ]);
  assert.deepEqual(playerRanks(div.athletes), [
    ["qb", 1],
    ["rb", 2],
    ["k", 3],
    ["dst", 4],
  ]);
  assert.equal(wc.teams[1].points.overall, 2000);
  assert.deepEqual(wc.teams[1].points, div.teams[0].points);
});

test("missing scores stay unranked while zero beats a negative score", () => {
  const t = tournament({ wildcard: { qb: 0, k: null, rb: -0.1 } });
  const { teams, athletes } = standings(t);
  assert.deepEqual(teamRanks(teams), [
    ["Beta", 1],
    ["Gamma", 2],
    ["Alpha", null],
  ]);
  assert.deepEqual(
    teams.map((m) => m.points.overall),
    [0, -10, null],
  );
  assert.deepEqual(playerRanks(athletes), [
    ["qb", 1],
    ["rb", 2],
    ["dst", null],
    ["k", null],
  ]);
  assert.ok(standings(t, "superbowl").teams.every((m) => m.rank === null));
});

test("elimination keeps points through the loss, ignores later scores and preserves the roster", () => {
  const t = tournament({
    wildcard: { qb: 10.1, dst: 4 },
    divisional: { qb: 20.22, k: 2, dst: 99 },
    conference: { qb: 99, k: 3, dst: 99 },
    superbowl: { qb: 99, k: 4, dst: 99 },
  });
  t.eliminations = { BUF: "divisional", CAR: "wildcard", SEA: "superbowl" };
  const { teams, athletes } = standings(t);
  const beta = teams.find((m) => m.teamName === "Beta");
  assert.deepEqual(
    beta.roster.map((p) => p.id),
    ["qb", "k"],
  );
  assert.deepEqual(beta.roster[0].points, {
    wildcard: 1010,
    divisional: 2022,
    conference: null,
    superbowl: null,
    overall: 3032,
  });
  assert.deepEqual(beta.roster[1].points, {
    wildcard: null,
    divisional: 200,
    conference: 300,
    superbowl: 400,
    overall: 900,
  });
  assert.equal(beta.points.overall, 3932);
  assert.equal(athletes.find((p) => p.id === "dst").points.overall, 400);
  assert.deepEqual(teamRanks(standings(t, "conference").teams), [
    ["Beta", 1],
    ["Alpha", null],
    ["Gamma", null],
  ]);
  assert.equal(t.scores.conference.qb, 99);
});

test("only selected players rank after lock, except in the historical archive", () => {
  const t = tournament({ wildcard: { unused: 40, outside: 80, qb: 15 } });
  const ids = (overrides) => standings({ ...t, ...overrides }).athletes.map((a) => a.id);
  assert.deepEqual(ids({}), ["qb", "dst", "k", "rb"]);
  assert.deepEqual(ids({ locked: false }), ["unused", "qb", "dst", "k", "rb"]);
  assert.deepEqual(ids({ archive: true }), ["unused", "qb", "dst", "k", "rb"]);
});
