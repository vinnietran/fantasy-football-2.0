import test from "node:test";
import assert from "node:assert/strict";
import { readPlayerRows } from "../shared/bankroll-results.mjs";
import { matchResults, parseResults } from "../shared/import.mjs";
import { kickerNames, kickerSeason } from "../shared/kickers.mjs";
import { clubs, players } from "../shared/roster.mjs";

const query = { date: "2027-01-17", team: "LAR", slateId: "123" };
const qb = { id: "q1", name: "CJ Test", team: "LAR", pos: "QB" };
const defense = { id: "LAR-DST", name: "Rams Defense", team: "LAR", pos: "DST" };
const kicking = { id: "LAR-K", name: "Rams Kicking", team: "LAR", pos: "K" };
const player = { player: " C.J. Test Jr. ", pos: "qb", team: "LA", actual_fpts: 35.88 };

test("players view supports nested data and checks every level of slate metadata", () => {
  const payload = {
    sport: "NFL",
    view: "players",
    metadata: { slate_date: "1/17/2027", team: "LA" },
    data: {
      slate: { id: 123, date: query.date },
      results: { players: [{ ...player, proj_fpts: 20, actual_own: 10 }] },
    },
  };
  const rows = readPlayerRows(payload, query);
  assert.deepEqual(rows, [{ name: "C.J. Test Jr.", team: "LAR", pos: "QB", actual: "35.88" }]);
  assert.deepEqual(matchResults(rows, [qb, qb]).scores, { q1: 35.88 });
  assert.deepEqual(readPlayerRows({ rows: [] }, query), []);
});

test("null and blank actuals remain missing, and an explicit zero stays a score", () => {
  for (const [actual, expected] of [
    [null, ""],
    [" ", ""],
    [0, "0"],
    ["0.00", "0.00"],
    [-2, "-2"],
  ]) {
    const rows = readPlayerRows(
      [{ playerName: "CJ Test", team_abbr: "LAR", position: "QB", actual }],
      query,
    );
    assert.equal(rows[0].actual, expected);
    const { scores, missing } = matchResults(rows, [qb]);
    assert.deepEqual(scores, expected === "" ? {} : { q1: Number(expected) });
    assert.deepEqual(missing, expected === "" ? [qb.name] : []);
  }
});

test("reject mixed, unexpected or invalid date, team, sport, view and slate metadata", () => {
  const mismatch = [
    { sport: "nba" },
    { date: "2027-01-18" },
    { slateDate: "2027-02-30" },
    { view: "summary" },
    { team: "LAC" },
    { slate: "456" },
    { slate: { id: 456 } },
    { slate_id: "456" },
    { draftGroupId: 456 },
  ];
  for (const meta of mismatch) {
    assert.throws(() => readPlayerRows({ data: { meta, rows: [player] } }, query), /BankrollSZN/);
    assert.throws(() => readPlayerRows([player, { ...player, ...meta }], query), /BankrollSZN/);
  }
  assert.throws(() => readPlayerRows({ slate: { id: 999 }, players: [player] }, query), /slate/);
  assert.throws(
    () =>
      readPlayerRows([
        { ...player, slate_id: 123 },
        { ...player, slate_id: 456 },
      ]),
    /slate/,
  );
});

test("fail closed when the player response is malformed, ambiguous or contains only projections", () => {
  const base = { name: "Test Player", team: "LA", pos: "TE" };
  for (const payload of [
    null,
    {},
    "No data",
    [null],
    { data: {} },
    { error: "failed", rows: [] },
    { players: [player], rows: [] },
    { contests: [player] },
    [{ ...base, proj_fpts: 42, fpts: 42, points: 42, actual_own: 10 }],
    [{ ...player, actual: 0 }],
    [{ ...player, team: "" }],
    [{ ...player, pos: "CPT" }],
    [{ ...player, pos: "Q1B" }],
    [{ ...player, player: null }],
    [{ ...player, actualFpts: 3 }],
  ])
    assert.throws(() => readPlayerRows(payload, query), /BankrollSZN/);
  for (const bad of [true, false, {}, [], undefined, NaN, Infinity, "DNP", "1.123", "1e2", "50%"]) {
    assert.throws(() => readPlayerRows([{ ...player, actual_fpts: bad }], query), /invalid actual/);
  }
});

test("CSV and direct imports use the same team defense and team kicking rules", () => {
  const rows = readPlayerRows(
    [
      player,
      { name: "LA", team: "LA", pos: "D/ST", actualPoints: "-1" },
      { name: "Sam Test", team: "LAR", pos: "K", actual: "7" },
      { name: "Sam Test", team: "LA", pos: "PK", actual: "7.00" },
      { name: "Lee Test", team: "LA", pos: "K", actual: 3 },
    ],
    query,
  );
  const picks = [qb, defense, kicking];
  const result = matchResults(rows, picks);
  assert.deepEqual(result.scores, { q1: 35.88, "LAR-DST": -1, "LAR-K": 10 });
  const { kickers, ...teamTotals } = result;
  assert.deepEqual(kickers, {
    "LAR-K": [
      { name: "Sam Test", points: 7 },
      { name: "Lee Test", points: 3 },
    ],
  });
  assert.deepEqual(
    teamTotals,
    parseResults(
      "player,team,pos,actual_fpts\nCJ Test,LAR,QB,35.88\nRams,LA,DEF,-1\nLAR K,LA,K,10",
      picks,
    ),
  );
  const conflicting = [
    ...rows,
    { ...rows[0], actual: "12" },
    { ...rows[1], actual: "0" },
    { ...rows[2], name: "LA Kicking", actual: "10" },
  ];
  assert.deepEqual(matchResults(conflicting, picks), {
    scores: {},
    missing: [],
    unmatched: [],
    conflicts: picks.map((p) => p.name),
  });
});

test("kicker names are scoring-only and every club keeps just its team pick", () => {
  assert.deepEqual(Object.keys(kickerNames).sort(), clubs.map((c) => c.id).sort());
  for (const { id } of clubs) {
    const names = kickerNames[id];
    assert.equal(new Set(names).size, names.length);
    const picks = players.filter((p) => p.team === id && p.pos === "K");
    assert.deepEqual(
      picks.map((p) => p.id),
      [id + "-K"],
    );
    assert.ok(!names.includes(picks[0].name));
  }
});

test("map a rostered kicker by name only inside the right team and season", () => {
  const team = Object.keys(kickerNames).find((id) => kickerNames[id].length);
  const name = kickerNames[team][0];
  const pick = { id: team + "-K", name: "Team Kicking", team, pos: "K" };
  const entry = { player: name, team, actual: 6 };
  const slate = { team, date: kickerSeason + 1 + "-01-12" };
  const rows = readPlayerRows([entry], slate);
  assert.equal(rows[0].pos, "K");
  assert.deepEqual(matchResults(rows, [pick], kickerSeason).scores, { [pick.id]: 6 });
  const csv = "player,team,pos,actual_fpts\n" + name + "," + team + ",,6";
  assert.deepEqual(parseResults(csv, [pick], kickerSeason).scores, { [pick.id]: 6 });
  assert.deepEqual(parseResults(csv, [pick], kickerSeason - 1).scores, {});
  const other = clubs.find((c) => c.id !== team).id;
  assert.throws(
    () => readPlayerRows([{ ...entry, team: other }], { ...slate, team: other }),
    /pos/,
  );
  assert.throws(() => readPlayerRows([entry], { ...slate, date: kickerSeason + "-01-12" }), /pos/);
  assert.equal(readPlayerRows([{ ...entry, pos: "WR" }], slate)[0].pos, "WR");
});

test("a replacement after roster lock counts, while unknown blanks and duplicates remain safe", () => {
  const starter = { team: "LA", player: "Starter One", pos: "K", actual: null };
  const backup = { team: "LA", player: "Replacement Two", pos: "PK", actual: 5 };
  const run = (...rows) => matchResults(readPlayerRows(rows, query), [kicking, kicking]);
  assert.deepEqual(run({ ...starter, dnp: true }, backup, backup).scores, { "LAR-K": 5 });
  assert.deepEqual(run({ ...starter, dnp: true }).scores, {});
  assert.deepEqual(run(starter, backup).scores, {});
  assert.deepEqual(run({ ...starter, actual: 0 }, backup).scores, { "LAR-K": 5 });
  const csv =
    "player,team,pos,actual_fpts,dnp\nStarter One,LAR,K,,true\nReplacement Two,LA,PK,5,false";
  assert.deepEqual(parseResults(csv, [kicking]), run({ ...starter, dnp: true }, backup));
});
