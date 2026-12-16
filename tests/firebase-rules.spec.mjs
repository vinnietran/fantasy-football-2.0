// Run against a local demo emulator only. Example:
// firebase emulators:exec --only firestore --project demo-endzone-rules "node --test tests/firebase-rules.spec.mjs"
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} from "@firebase/rules-unit-testing";
import {
  doc,
  collection,
  deleteDoc,
  getDocFromServer,
  getDocsFromServer,
  runTransaction,
  setDoc,
  setLogLevel,
  updateDoc,
  writeBatch,
  serverTimestamp,
} from "firebase/firestore";
import { clubs, players, defaultSlots, rosterSeason, eligible } from "../shared/roster.mjs";

let env, guest, host, player, second, outsider;
const teams = clubs.slice(0, 14).map((c) => c.id);
const field = players.filter((p) => teams.includes(p.team));
const byId = Object.fromEntries(field.map((p) => [p.id, p]));
const picks = defaultSlots.map(
  (s, i) => field.find((p) => teams[i] === p.team && eligible(s, p)).id,
);
const fee = { amountCents: 2500, dueDate: "2027-01-16" };
const results = {
  started: false,
  instructions: "Ask the host",
  eliminations: {},
  scores: { wildcard: {}, divisional: {}, conference: {}, superbowl: {} },
};
const pool = {
  hostId: "host",
  hostName: "Organizer",
  name: "Playoff pool",
  teams,
  slots: defaultSlots,
  season: rosterSeason,
  locked: false,
  fee,
};

before(async () => {
  const endpoint = process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:18184";
  assert.match(endpoint, /^(127\.0\.0\.1|localhost):\d+$/);
  setLogLevel("silent");
  env = await initializeTestEnvironment({
    projectId: "demo-endzone-rules",
    firestore: {
      host: "127.0.0.1",
      port: Number(endpoint.split(":")[1]),
      rules: await readFile(new URL("../firestore.rules", import.meta.url), "utf8"),
    },
  });
  guest = env.unauthenticatedContext().firestore();
  [host, player, second, outsider] = ["host", "player", "second", "outsider"].map((uid) =>
    env.authenticatedContext(uid).firestore(),
  );
});
after(async () => env?.cleanup());

// Firestore Rules lower() folds ASCII letters, preserving non-ASCII characters.
const key = (name) =>
  createHash("sha256")
    .update(name.trim().replace(/[A-Z]/g, (c) => c.toLowerCase()))
    .digest("hex");
const poolId = () => randomBytes(16).toString("base64url");
const ref = (db, id, path = "") => doc(db, "pools/" + id + (path ? "/" + path : ""));
const get = (db, id, path) => getDocFromServer(ref(db, id, path));
const list = (db, id, path) => getDocsFromServer(collection(db, "pools/" + id + "/" + path));
const put = (db, id, path, value) => setDoc(ref(db, id, path), value);
const patch = (db, id, path, value) => updateDoc(ref(db, id, path), value);

function addMember(batch, db, id, uid, teamName, extra = {}) {
  batch.set(ref(db, id, "entries/" + uid), {
    id: uid,
    name: uid,
    teamName,
    ready: false,
    ...extra,
  });
  batch.set(ref(db, id, "names/" + key(teamName)), { uid });
  batch.set(doc(db, "users/" + uid + "/pools/" + id), { joinedAt: serverTimestamp() });
}

async function create(overrides = {}) {
  const id = poolId();
  const batch = writeBatch(host);
  batch.set(ref(host, id), { ...pool, ...overrides });
  batch.set(ref(host, id, "private/field"), { byId });
  batch.set(ref(host, id, "private/results"), results);
  batch.set(ref(host, id, "private/ledger"), { count: 0 });
  addMember(batch, host, id, "host", "Host Team");
  await batch.commit();
  return id;
}

function join(db, id, uid, team = "The " + uid, extra) {
  const batch = writeBatch(db);
  addMember(batch, db, id, uid, team, extra);
  return batch.commit();
}

function submit(db, id, uid, selections) {
  const batch = writeBatch(db);
  batch.set(ref(db, id, "picks/" + uid), { picks: selections });
  batch.update(ref(db, id, "entries/" + uid), { ready: true });
  return batch.commit();
}

function payment(db, id, memberId, paid, count) {
  const batch = writeBatch(db);
  const target = ref(db, id, "payments/" + memberId);
  if (paid) batch.set(target, { paidAt: serverTimestamp() });
  else batch.delete(target);
  batch.set(ref(db, id, "private/ledger"), { count, memberId });
  return batch.commit();
}

test("only the historical archive is publicly listable and it is read only", async () => {
  for (const path of ["teams", "scores"]) {
    await assertSucceeds(getDocsFromServer(collection(guest, path)));
    await assertSucceeds(getDocFromServer(doc(guest, path, "old")));
    await assertFails(setDoc(doc(host, path, "new"), { changed: true }));
  }
  for (const path of ["playoffV2/private/accounts", "users", "pools", "unknown"]) {
    await assertFails(getDocsFromServer(collection(host, path)));
  }
  await assertFails(setDoc(doc(host, "playoffV2/private/accounts/me"), { name: "X" }));
});

test("invite preview is public, host ownership and roster field are immutable", async () => {
  const id = await create();
  assert.deepEqual((await get(guest, id)).data(), pool);
  await assertFails(create({ hostId: "outsider" }));
  await assertFails(create({ teams: teams.slice(1) }));
  await assertFails(create({ fee: { ...fee, instructions: "Private" } }));
  await assertFails(create({ leaked: "field" }));
  await assertFails(patch(host, id, "", { hostId: "player" }));
  await assertFails(patch(host, id, "", { slots: [] }));
  await assertFails(patch(host, id, "private/field", { byId: {} }));
  await assertFails(deleteDoc(ref(host, id)));
  for (const actor of [guest, outsider]) {
    for (const path of ["private/field", "private/results", "private/ledger", "entries/host"]) {
      await assertFails(get(actor, id, path));
    }
    await assertFails(list(actor, id, "entries"));
    await assertFails(list(actor, id, "names"));
    await assertFails(list(actor, id, "picks"));
    await assertFails(list(actor, id, "payments"));
  }
  assert.equal((await get(outsider, id, "entries/outsider")).exists(), false);
  assert.equal((await get(outsider, id, "names/" + key("New"))).exists(), false);
  await assertFails(get(guest, id, "names/" + key("New")));
});

test("joining requires one's own unique name claim, entry and dashboard index in one batch", async () => {
  const id = await create();
  await assertFails(join(guest, id, "player"));
  await assertFails(join(player, id, "second"));
  await assertFails(join(player, id, "player", "HOST TEAM"));
  await assertFails(join(player, id, "player", "Bad", { ready: true }));
  await assertFails(join(player, id, "player", "Bad", { paidAt: "today" }));
  await assertFails(put(player, id, "names/" + key("Test"), { uid: "player" }));
  await assertFails(
    put(player, id, "entries/player", {
      id: "player",
      name: "Player",
      teamName: "Test",
      ready: false,
    }),
  );
  await assertFails(
    setDoc(doc(player, "users/player/pools/" + id), { joinedAt: serverTimestamp() }),
  );
  await assertSucceeds(join(player, id, "player", "Équipe #1 🏈"));
  await assertFails(join(second, id, "second", "ÉQUIPE #1 🏈"));
  await assertSucceeds(join(second, id, "second"));
  assert.equal((await list(player, id, "entries")).size, 3);
  await assertSucceeds(getDocsFromServer(collection(player, "users/player/pools")));
  await assertFails(getDocsFromServer(collection(host, "users/player/pools")));
  await assertFails(patch(player, id, "entries/player", { ready: true }));
  await assertFails(patch(player, id, "entries/player", { teamName: "Renamed" }));
  await assertSucceeds(get(player, id, "private/field"));
  await assertSucceeds(get(player, id, "private/results"));
});

test("14 eligible picks require every club, private until lock and frozen after it", async () => {
  const id = await create();
  await join(player, id, "player");
  await join(second, id, "second");
  await assertFails(submit(second, id, "player", picks));
  await assertFails(submit(player, id, "player", picks.slice(1)));
  await assertFails(submit(player, id, "player", [picks[1], ...picks.slice(1)]));
  await assertFails(
    submit(player, id, "player", [picks[2], picks[1], picks[0], ...picks.slice(3)]),
  );
  await assertFails(submit(player, id, "player", ["unknown", ...picks.slice(1)]));
  await assertFails(submit(player, id, "player", [...picks.slice(0, 13), teams[12] + "-DST"]));
  await assertFails(put(player, id, "picks/player", { picks }));
  await assertSucceeds(submit(player, id, "player", picks));
  await assertSucceeds(submit(player, id, "player", picks));
  await assertSucceeds(get(player, id, "picks/player"));
  await assertSucceeds(list(host, id, "picks"));
  await assertFails(get(second, id, "picks/player"));
  await assertFails(list(second, id, "picks"));
  await assertFails(patch(player, id, "", { locked: true }));
  await patch(host, id, "", { locked: true });
  await assertFails(join(outsider, id, "outsider"));
  await assertFails(submit(player, id, "player", picks));
  await assertSucceeds(list(second, id, "picks"));
  await assertFails(list(outsider, id, "picks"));
  await assertFails(get(outsider, id, "picks/player"));
  await assertFails(deleteDoc(ref(player, id, "picks/player")));
});

test("only host scores and the first score prevents reopening", async () => {
  const id = await create();
  const changes = { started: true, "scores.wildcard": { [picks[0]]: 10.02 } };
  await join(player, id, "player");
  await assertFails(patch(host, id, "private/results", changes));
  await assertFails(patch(host, id, "private/results", { "scores.wildcard": { example: -1 } }));
  await patch(host, id, "", { locked: true });
  await patch(host, id, "", { locked: false });
  await patch(host, id, "", { locked: true });
  await assertFails(patch(player, id, "private/results", changes));
  await assertSucceeds(patch(host, id, "private/results", changes));
  await assertFails(put(host, id, "private/results", results));
  await assertFails(patch(host, id, "", { locked: false }));
  await assertSucceeds(patch(host, id, "private/results", { instructions: "Updated" }));
});

test("payments remain private, paired with host ledger changes and protected against stale amounts", async () => {
  const id = await create();
  await join(player, id, "player");
  await join(second, id, "second");
  await patch(host, id, "", { locked: true });
  assert.equal((await get(host, id, "payments/player")).exists(), false);
  assert.equal((await get(player, id, "payments/player")).exists(), false);
  await assertFails(get(outsider, id, "payments/outsider"));
  await assertFails(get(player, id, "private/ledger"));
  await assertFails(payment(player, id, "player", true, 1));
  await assertFails(payment(host, id, "outsider", true, 1));
  await assertFails(payment(host, id, "player", true, 2));
  await assertFails(put(host, id, "payments/player", { paidAt: serverTimestamp() }));
  await assertSucceeds(
    runTransaction(host, async (tx) => {
      const ledger = ref(host, id, "private/ledger");
      const target = ref(host, id, "payments/player");
      const existing = await tx.get(target);
      const count = (await tx.get(ledger)).data().count;
      assert.equal(existing.exists(), false);
      tx.set(target, { paidAt: serverTimestamp() });
      tx.set(ledger, { count: count + 1, memberId: "player" });
    }),
  );
  await assertFails(put(host, id, "private/ledger", { count: 0, memberId: "player" }));
  await assertFails(patch(host, id, "payments/player", { paidAt: serverTimestamp() }));
  await assertSucceeds(get(player, id, "payments/player"));
  await assertFails(get(second, id, "payments/player"));
  await assertFails(list(player, id, "payments"));
  await assertSucceeds(list(host, id, "payments"));
  await assertFails(patch(host, id, "", { fee: null }));
  await assertFails(patch(host, id, "", { fee: { ...fee, amountCents: 1000 } }));
  await assertSucceeds(patch(host, id, "", { fee: { ...fee, dueDate: "" } }));
  await assertSucceeds(payment(host, id, "host", true, 2));
  await assertSucceeds(payment(host, id, "player", false, 1));
  await assertSucceeds(payment(host, id, "host", false, 0));
  await assertSucceeds(patch(host, id, "", { fee: null }));
  await assertFails(payment(host, id, "player", true, 1));
});
