import assert from "node:assert/strict";
import test from "node:test";
import {
  clubs,
  defaultSlots,
  eligible,
  players,
  positions,
  validateConfig,
  validateRoster,
} from "../shared/roster.mjs";

const teams = clubs.slice(0, 14).map((club) => club.id);
const config = { teams, slots: defaultSlots };
const picks = defaultSlots.map(
  (slot, i) => players.find((player) => player.team === teams[i] && eligible(slot, player)).id,
);

test("all 32 NFL clubs have skill players and exactly two team units", () => {
  const ids = new Set(clubs.map((club) => club.id));
  assert.equal(ids.size, 32);
  assert.ok(ids.has("LAR") && !ids.has("LA"));
  assert.equal(new Set(players.map((p) => p.id)).size, players.length);
  for (const player of players) {
    assert.ok(ids.has(player.team));
    assert.ok(player.name.trim());
    if (["K", "DST"].includes(player.pos)) {
      assert.equal(player.id, `${player.team}-${player.pos}`);
    } else {
      assert.ok(["QB", "RB", "WR", "TE"].includes(player.pos));
      assert.match(player.id, /^00-\d+$/);
      if (player.espn) assert.match(player.espn, /^\d+$/);
    }
  }
  for (const team of ids) {
    const pool = players.filter((p) => p.team === team);
    for (const slot of positions) {
      assert.ok(
        pool.some((p) => eligible(slot, p)),
        `${team} needs a ${slot}`,
      );
    }
  }
});

test("FLEX accepts RB, WR and TE only", () => {
  for (const pos of positions) {
    assert.equal(eligible("FLEX", { pos }), ["RB", "WR", "TE"].includes(pos));
  }
  assert.equal(eligible("QB", { pos: "TE" }), false);
  assert.equal(eligible("QB", undefined), false);
  assert.equal(eligible("OL", { pos: "OL" }), false);
});

test("organizer must choose exactly 14 distinct clubs and 14 valid positions", () => {
  assert.equal(validateConfig(config), "");
  assert.equal(validateConfig({ teams, slots: defaultSlots.with(0, "FLEX") }), "");
  assert.ok(validateConfig({ teams: teams.with(1, teams[0]), slots: defaultSlots }));
  assert.ok(validateConfig({ teams: teams.with(1, "FAKE"), slots: defaultSlots }));
  assert.ok(validateConfig({ teams: teams.slice(1), slots: defaultSlots }));
  assert.ok(validateConfig({ teams, slots: defaultSlots.with(1, "LB") }));
  assert.ok(validateConfig({ teams, slots: [...defaultSlots, "QB"] }));
  assert.ok(validateConfig({ teams, slots: Array(14) }));
  assert.ok(validateConfig(null));
});

test("picks follow the configured positions and cover the field in any order", () => {
  assert.equal(validateRoster(config, picks), "");
  assert.equal(validateRoster({ teams: teams.toReversed(), slots: defaultSlots }, picks), "");
  const slots = defaultSlots.with(0, "K");
  assert.equal(validateRoster({ teams, slots }, picks.with(0, `${teams[0]}-K`)), "");
  assert.ok(validateRoster({ teams, slots }, picks));
  assert.ok(
    validateRoster(
      config,
      picks.with(9, players.find((p) => p.team === teams[9] && p.pos === "QB").id),
    ),
  );
});

test("reject missing or unknown picks, non-playoff clubs and duplicate clubs across units", () => {
  assert.ok(validateRoster(config, null));
  assert.ok(validateRoster(config, picks.slice(1)));
  assert.ok(validateRoster(config, picks.with(1, "unknown")));
  assert.ok(validateRoster(config, picks.with(12, `${clubs[14].id}-K`)));
  assert.ok(validateRoster(config, picks.with(1, picks[0])));
  assert.ok(validateRoster(config, picks.with(12, `${teams[0]}-K`)));
  assert.ok(validateRoster(config, picks.with(13, `${teams[12]}-DST`)));
});

test("a tournament's saved roster pool outlives a catalog refresh", () => {
  const saved = players.map((p) => (p.id === picks[0] ? { ...p, id: "former-player" } : p));
  const tournament = { ...config, players: saved };
  assert.equal(validateRoster(tournament, picks.with(0, "former-player")), "");
  assert.ok(validateRoster(tournament, picks));
  assert.ok(validateRoster(config, picks.with(0, "former-player")));
});
