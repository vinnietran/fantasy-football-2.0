import assert from "node:assert/strict";
import test from "node:test";
import { parseResults } from "../shared/import.mjs";

const qb = { id: "qb1", name: "CJ Test", team: "LAR", pos: "QB" };
const receiver = { id: "wr1", name: "Jay O’Neill-Smith", team: "JAX", pos: "WR" };
const defense = { id: "LAR-DST", name: "Rams Defense", team: "LAR", pos: "DST" };
const kicking = { id: "LAR-K", name: "Rams Kicking", team: "LAR", pos: "K" };
const header = "player,team,pos,actual_fpts";
const csv = (...rows) => [header, ...rows].join("\n");

test("matches eligible players and units, ignoring unrelated rows and projections", () => {
  const text = [
    "\uFEFFplayer,dk_id,team,opp,pos,salary,proj_fpts,actual_fpts,diff,contest_type,proj_own,actual_own,own_diff",
    '"C.J. Test, Jr.",123,LA,SEA,QB,5100,12.4,18.36,5.96,150max,4,6,2',
    '"Jay O\'Neill Smith III",124,JAC,IND,WR,3800,7.1,0,-7.1,150max,11,12,1',
    '"LA DST",125,LA,SEA,D/ST,2200,3.7,-2,-5.7,150max,5,4,-1',
    '"C.J. Test",126,LAC,LV,QB,4500,8.8,99,90.2,150max,4,4,0',
    '"C.J. Test",127,LAR,SEA,WR,3000,2,9,7,150max,1,1,0',
    '"Backup",128,LA,SEA,QB,3000,2,,0,150max,1,1,0',
    "",
  ].join("\r\n");
  assert.deepEqual(parseResults(text, [qb, receiver, defense, kicking, qb]), {
    scores: { qb1: 18.36, wr1: 0, "LAR-DST": -2 },
    missing: [],
    conflicts: [],
    unmatched: ["Rams Kicking"],
  });
});

test("distinguishes blank actuals, explicit negative scores, and absent players", () => {
  const text =
    " Actual_FPTS ,proj_fpts,POS,player,team\n  ,19,QB,CJ Test,LAR\n-.10,4,WR,Jay ONeill-Smith,jax";
  assert.deepEqual(parseResults(text, [qb, receiver, defense]), {
    scores: { wr1: -0.1 },
    missing: ["CJ Test"],
    conflicts: [],
    unmatched: ["Rams Defense"],
  });
});

test("duplicate lines never double count or overwrite a conflicting value", () => {
  const text = csv(
    "CJ Test,LA,QB,24",
    "CJ Test,LAR,QB,24.00",
    "Rams,LA,DST,3",
    "LA Defense,LA,DEF,1",
  );
  assert.deepEqual(parseResults(text, [qb, defense]), {
    scores: { qb1: 24 },
    conflicts: ["Rams Defense"],
    missing: [],
    unmatched: [],
  });
});

test("ambiguous normalized player names require review", () => {
  const other = { ...qb, id: "qb2", name: "CJ Test Sr." };
  const result = parseResults(csv("CJ Test,LA,QB,18.22"), [qb, other]);
  assert.deepEqual(result.scores, {});
  assert.deepEqual(result.conflicts, ["CJ Test", "CJ Test Sr."]);
});

test("kicking counts each kicker once and rejects partial or mixed totals", () => {
  const first = "Sam Test,LA,PK,7";
  const team = "Rams Kicking,LAR,K,11";
  const run = (...rows) => parseResults(csv(...rows), [kicking]);
  assert.deepEqual(run(team).scores, { "LAR-K": 11 });
  assert.deepEqual(run(first, first, "Mike Test,LAR,K,4").scores, { "LAR-K": 11 });
  assert.deepEqual(run(first, team).conflicts, ["Rams Kicking"]);
  const partial = run(first, "Mike Test,LAR,K,");
  assert.deepEqual(partial.missing, ["Rams Kicking"]);
  assert.deepEqual(partial.scores, {});
});

test("malformed or overprecise scores never become a zero or rounded result", () => {
  for (const value of ["DNP", "1e2", "0x20", "infinity", "1.125", "=1+2", "99 pts"]) {
    const result = parseResults(csv(`CJ Test,LA,QB,${value}`), [qb]);
    assert.deepEqual(result.scores, {});
    assert.deepEqual(result.conflicts, ["CJ Test"]);
  }
});

test("reports incorrect export formats and malformed CSV", () => {
  assert.throws(
    () => parseResults("player,pos,team,proj_fpts\nCJ Test,QB,LA,6", [qb]),
    /actual_fpts/,
  );
  assert.throws(
    () => parseResults(`${header},actual_fpts\nCJ Test,LA,QB,1,2`, [qb]),
    /actual_fpts/,
  );
  assert.throws(() => parseResults(header, [qb]), /no player rows/);
  assert.throws(() => parseResults(csv("CJ Test,LA,QB"), [qb]), /row 2/);
  assert.throws(() => parseResults(csv('"CJ Test,LA,QB,24'), [qb]), /Invalid results CSV/);
});
