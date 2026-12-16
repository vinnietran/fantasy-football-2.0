import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApi } from "../server/api.mjs";
import { createStore, fileStore } from "../server/store.mjs";
import { clubs, players, defaultSlots, eligible, rosterSeason } from "../shared/roster.mjs";

const teams = clubs.slice(0, 14).map((club) => club.id);
const picks = defaultSlots.map(
  (slot, i) => players.find((p) => p.team === teams[i] && eligible(slot, p)).id,
);
const config = {
  name: "Wildcard",
  teamName: "Host Team",
  slots: defaultSlots,
  teams,
  season: rosterSeason,
};
const password = "private password";

// The default suite uses a private temporary directory. The same suite can
// exercise an explicitly selected local demo Firestore emulator.
const useEmulator = process.env.PLAYOFF_TEST_EMULATOR === "1";
if (useEmulator) {
  assert.equal(process.env.PLAYOFF_STORE, "firestore");
  assert.equal(process.env.FIREBASE_PROJECT_ID, "demo-playoff-pool");
  assert.match(process.env.FIRESTORE_EMULATOR_HOST ?? "", /^127\.0\.0\.1:\d+$/);
}

async function setup(t) {
  const dir = await mkdtemp(join(tmpdir(), "playoff-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, "db.json");
  const suffix = useEmulator ? "+" + randomUUID() : "";
  const start = () => createApi(useEmulator ? createStore() : fileStore(file));
  let api = start();
  const client = () => {
    let cookie = "";
    const send = async (method, path, body, expected = 200, headers = {}) => {
      const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]);
      req.method = method;
      req.url = "/api" + path;
      req.socket = { remoteAddress: "127.0.0.1", encrypted: true };
      req.headers = {
        host: "pool.example",
        origin: "https://pool.example",
        "content-type": "application/json",
        cookie,
        ...headers,
      };
      const res = {
        statusCode: 200,
        setHeader(key, value) {
          this[key] = value;
        },
        end(raw) {
          this.body = JSON.parse(raw);
        },
      };
      await api(req, res);
      assert.equal(res.statusCode, expected, method + " " + path + " " + (res.body.error ?? ""));
      assert.equal(res["Cache-Control"], "private, no-store");
      if (expected >= 400) assert.ok(res.body.error);
      if (res["Set-Cookie"]) {
        assert.match(res["Set-Cookie"], /HttpOnly; SameSite=Lax; Max-Age=\d+; Secure/);
        [cookie] = res["Set-Cookie"].split(";");
      }
      return res.body;
    };
    return {
      send,
      cookie: () => cookie,
      signup: (name) =>
        send("POST", "/signup", { name, email: name + suffix + "@example.com", password }),
      create: async () => (await send("POST", "/tournaments", config)).tournament,
    };
  };
  return {
    file,
    client,
    restart: () => {
      api = start();
    },
  };
}

test("authentication persists safely, rejects cross-origin writes, expires sessions on logout", async (t) => {
  const { client, file, restart } = await setup(t);
  const host = client();
  assert.equal((await host.send("GET", "/me")).user, null);
  await host.send("POST", "/tournaments", config, 401);
  await host.send("POST", "/signup", {}, 403, { origin: "https://other.example" });
  await host.send("POST", "/signup", { name: "Host", email: "bad", password }, 400);
  const { user } = await host.signup("Host");
  assert.match(user.email, /^host(\+[0-9a-f-]+)?@example\.com$/);
  const credentials = { email: user.email, password };
  await client().send("POST", "/signup", { ...credentials, name: "Host" }, 409);
  const { id } = await host.create();
  const oldCookie = host.cookie();
  if (useEmulator) {
    const endpoint =
      "http://" +
      process.env.FIRESTORE_EMULATOR_HOST +
      "/v1/projects/demo-playoff-pool/databases/(default)/documents/playoffV2/private/";
    for (const path of ["accounts", "sessions", "tournaments/" + id]) {
      assert.equal((await fetch(endpoint + path)).status, 403);
    }
  } else {
    const raw = await readFile(file, "utf8");
    assert.ok(!raw.includes(password) && !raw.includes(oldCookie.split("=")[1]));
  }
  restart();
  assert.equal((await host.send("GET", "/me")).tournaments[0].id, id);
  await host.send("POST", "/logout", {});
  assert.equal((await host.send("GET", "/me", undefined, 200, { cookie: oldCookie })).user, null);
  await host.send("POST", "/login", { ...credentials, password: "incorrect" }, 401);
  assert.deepEqual((await host.send("POST", "/login", credentials)).user, user);
  assert.notEqual(host.cookie(), oldCookie);
});

test("one reusable invitation per tournament, atomic joins, private rosters and host controls", async (t) => {
  const { client } = await setup(t);
  const [host, a, b] = [client(), client(), client()];
  const [{ user }, { user: first }] = await Promise.all([
    host.signup("Host"),
    a.signup("First"),
    b.signup("Second"),
  ]);
  await host.send("POST", "/tournaments", { ...config, teams: teams.slice(1) }, 400);
  const pool = await host.create();
  const other = await host.create();
  assert.notEqual(other.id, pool.id);
  assert.equal(pool.members[0].id, user.id);
  assert.equal(pool.members[0].ready, false);
  assert.deepEqual(
    pool.players,
    players.filter((p) => teams.includes(p.team)),
  );
  const path = "/tournaments/" + pool.id;
  const preview = (await client().send("GET", path)).tournament;
  assert.equal(preview.name, config.name);
  for (const field of ["members", "scores", "eliminations"]) assert.ok(!(field in preview));
  await a.send("PUT", path + "/roster", { picks }, 403);
  await a.send("POST", path + "/join", { teamName: " host team " }, 409);
  await Promise.all([
    a.send("POST", path + "/join", { teamName: "A" }),
    b.send("POST", path + "/join", { teamName: "B" }),
  ]);
  const repeated = await a.send("POST", path + "/join", { teamName: "C" });
  assert.equal(repeated.tournament.memberCount, 3);
  assert.equal((await a.send("GET", "/me")).tournaments.length, 1);
  assert.equal((await a.send("GET", "/tournaments/" + other.id)).tournament.members, undefined);
  await a.send("PUT", path + "/roster", { picks: [picks[1], ...picks.slice(1)] }, 400);
  await a.send("PUT", path + "/roster", { picks: picks.slice(1) }, 400);
  await a.send("PUT", path + "/roster", { picks, id: user.id }, 200);
  const roster = async (viewer) => {
    const data = await viewer.send("GET", path);
    assert.doesNotMatch(JSON.stringify(data), /email|@example\.com|hash|salt/);
    const member = data.tournament.members.find((m) => m.id === first.id);
    assert.equal(member.ready, true);
    return member.picks;
  };
  assert.deepEqual(await roster(host), picks);
  assert.deepEqual(await roster(a), picks);
  assert.deepEqual(await roster(b), []);
  await a.send("PUT", path + "/settings", { locked: true, hostId: first.id }, 403);
  await b.send("PUT", path + "/round", {}, 403);
  await host.send("PUT", path + "/settings", { locked: true });
  assert.deepEqual(await roster(b), picks);
  assert.equal((await client().send("GET", path)).tournament.members, undefined);
  await a.send("PUT", path + "/roster", { picks }, 409);
  await host.send("PUT", path + "/settings", { locked: false });
  assert.deepEqual(await roster(b), []);
});

test("round saves retain historic points, stop later scoring, protect corrections and prevent edits", async (t) => {
  const { client } = await setup(t);
  const host = client();
  await host.signup("Organizer");
  const path = "/tournaments/" + (await host.create()).id;
  await host.send("PUT", path + "/roster", { picks });
  const save = async (round, scores, eliminated = [], status = 200) =>
    (await host.send("PUT", path + "/round", { round, scores, eliminated }, status)).tournament;
  await save("wildcard", {}, [], 409);
  await host.send("PUT", path + "/settings", { locked: true });
  const late = client();
  await late.signup("Late");
  await late.send("POST", path + "/join", { teamName: "Late" }, 409);
  await save("bad-round", {}, [], 400);
  await save("wildcard", { unrostered: 10 }, [], 400);
  await save("wildcard", { [picks[0]]: 1.234 }, [], 400);
  await save("wildcard", { [picks[0]]: "3" }, [], 400);
  await save("wildcard", {}, ["ZZZ"], 400);
  const wc = { [picks[0]]: 30.22, [picks[4]]: 0, [picks[13]]: -1 };
  await save("wildcard", wc, [teams[0]]);
  await host.send("PUT", path + "/settings", { locked: false }, 409);
  await save("divisional", { [picks[0]]: 1 }, [], 409);
  await save("divisional", {}, [teams[0]], 409);
  const div = { [picks[1]]: 15.94, [picks[12]]: 8 };
  await save("divisional", div, [teams[1]]);
  await save("wildcard", {}, [teams[12]], 409);
  const saved = await save("conference", { [picks[2]]: 24.3 }, [teams[2]]);
  assert.deepEqual(saved.scores.wildcard, wc);
  assert.deepEqual(saved.scores.divisional, div);
  assert.deepEqual(saved.eliminations, {
    [teams[0]]: "wildcard",
    [teams[1]]: "divisional",
    [teams[2]]: "conference",
  });
  await save("superbowl", { [picks[3]]: 24.3 });
  const corrected = await save("divisional", { [picks[1]]: 16.94 }, []);
  assert.equal(corrected.eliminations[teams[1]], undefined);
  assert.equal(corrected.eliminations[teams[0]], "wildcard");
  assert.deepEqual(corrected.scores.divisional, { [picks[1]]: 16.94 });
  assert.deepEqual(corrected.scores.superbowl, { [picks[3]]: 24.3 });
  await save("wildcard", {});
  await save("conference", {});
  await save("superbowl", {});
  await save("divisional", {});
  await host.send("PUT", path + "/settings", { locked: false }, 409);
});

const fee = {
  amountCents: 2525,
  dueDate: "2027-01-15",
  instructions: "Contact the host.\nInclude your team.",
};

test("fee previews hide instructions and members see only their own status even after lock", async (t) => {
  const { client, restart } = await setup(t);
  const [host, a, b, guest] = [client(), client(), client(), client()];
  const [{ user: organizer }, { user: first }, { user: second }] = await Promise.all([
    host.signup("Organizer"),
    a.signup("PlayerA"),
    b.signup("PlayerB"),
  ]);
  const fake = { paidAt: "2025-01-01", paid: true };
  const { tournament } = await host.send("POST", "/tournaments", {
    ...config,
    ...fake,
    fee: { ...fee, ...fake, instructions: "  " + fee.instructions + "\n" },
  });
  const path = "/tournaments/" + tournament.id;
  assert.deepEqual(tournament.fee, fee);
  assert.equal(tournament.members[0].paidAt, null);
  const payment = { memberId: first.id, paid: true, amountCents: fee.amountCents };
  const publicFee = { amountCents: fee.amountCents, dueDate: fee.dueDate };
  for (const visitor of [a, guest]) {
    const preview = (await visitor.send("GET", path)).tournament;
    assert.deepEqual(preview.fee, publicFee);
    assert.equal(preview.members, undefined);
    assert.doesNotMatch(JSON.stringify(preview), /instructions|paidAt|Contact the host/);
  }
  await guest.send("PUT", path + "/payment", payment, 401);
  await a.send("PUT", path + "/payment", payment, 403);
  const checkMember = (pool, id, paidAt) => {
    assert.deepEqual(pool.fee, fee);
    for (const member of pool.members) {
      if (member.id === id) assert.equal(member.paidAt, paidAt);
      else assert.ok(!Object.hasOwn(member, "paidAt"));
    }
  };
  const joined = await a.send("POST", path + "/join", { teamName: "One", fee: null, ...fake });
  checkMember(joined.tournament, first.id, null);
  await b.send("POST", path + "/join", { teamName: "Two" });
  const submitted = await a.send("PUT", path + "/roster", { picks, ...fake });
  checkMember(submitted.tournament, first.id, null);
  await a.send("PUT", path + "/fee", { fee: null }, 403);
  await a.send("PUT", path + "/payment", payment, 403);
  await b.send("PUT", path + "/payment", payment, 403);

  const marked = (await host.send("PUT", path + "/payment", payment)).tournament;
  const stamp = marked.members.find((m) => m.id === first.id).paidAt;
  assert.equal(new Date(stamp).toISOString(), stamp);
  assert.equal(marked.members.find((m) => m.id === second.id).paidAt, null);
  checkMember((await a.send("GET", path)).tournament, first.id, stamp);
  checkMember((await b.send("GET", path)).tournament, second.id, null);
  await host.send("PUT", path + "/settings", { locked: true });
  await host.send("PUT", path + "/payment", { ...payment, memberId: organizer.id });
  restart();
  const repeated = (await host.send("PUT", path + "/payment", payment)).tournament;
  assert.equal(repeated.members.find((m) => m.id === first.id).paidAt, stamp);
  assert.ok(repeated.members.find((m) => m.id === organizer.id).paidAt);
  checkMember((await a.send("GET", path)).tournament, first.id, stamp);
  const locked = (await b.send("GET", path)).tournament;
  checkMember(locked, second.id, null);
  assert.deepEqual(locked.members.find((m) => m.id === first.id).picks, picks);
  assert.deepEqual((await guest.send("GET", path)).tournament.fee, publicFee);
  for (const viewer of [host, a, b]) {
    assert.doesNotMatch(
      JSON.stringify(await viewer.send("GET", "/me")),
      /paidAt|fee|amountCents|instructions/,
    );
  }
});

test("fee validation, corrections and stale amounts remain safe after lock", async (t) => {
  const { client } = await setup(t);
  const host = client();
  const { user } = await host.signup("Host");
  const invalid = [
    ...[0, -1, 0.5, 100_000_000, "100", null].map((amountCents) => ({ amountCents })),
    ...["2027-02-29", "2027-11-31", "01/02/2027", "0000-01-01", null].map((dueDate) => ({
      dueDate,
    })),
    { instructions: "a".repeat(301) },
    { instructions: [] },
  ];
  for (const data of invalid) {
    await host.send("POST", "/tournaments", { ...config, fee: { ...fee, ...data } }, 400);
  }
  const pool = await host.create();
  assert.equal(pool.fee, null);
  const path = "/tournaments/" + pool.id;
  const setFee = async (value, expected) =>
    (await host.send("PUT", path + "/fee", { fee: value }, expected)).tournament;
  const mark = async (data = {}, expected) =>
    (
      await host.send(
        "PUT",
        path + "/payment",
        {
          memberId: user.id,
          amountCents: fee.amountCents,
          paid: true,
          ...data,
        },
        expected,
      )
    ).tournament;
  await host.send("PUT", path + "/settings", { locked: true });
  await mark({}, 409);
  await setFee(undefined, 400);
  await setFee({ ...fee, instructions: 42 }, 400);
  const previous = { amountCents: 1, dueDate: "", instructions: "" };
  assert.deepEqual((await setFee(previous)).fee, previous);
  await setFee(fee);
  await mark({ amountCents: previous.amountCents }, 409);
  await mark({ amountCents: undefined }, 400);
  await mark({ paid: "false" }, 400);
  await mark({ memberId: null }, 400);
  await mark({ memberId: "someone-else" }, 404);
  assert.equal((await host.send("GET", path)).tournament.members[0].paidAt, null);
  const paidAt = (await mark()).members[0].paidAt;
  assert.ok(paidAt);
  await setFee(null, 409);
  await setFee(previous, 409);
  await mark({ paid: false, amountCents: 50 }, 409);
  const revisedFee = { ...fee, dueDate: "2028-02-29", instructions: "x".repeat(300) };
  const revised = await setFee(revisedFee);
  assert.deepEqual(revised.fee, revisedFee);
  assert.equal(revised.members[0].paidAt, paidAt);
  assert.equal((await mark({ paid: false })).members[0].paidAt, null);
  assert.equal((await mark({ paid: false })).members[0].paidAt, null);
  await setFee({ ...previous, amountCents: 99_999_999 });
  assert.equal((await setFee(null)).fee, null);
  await mark({}, 409);
});
