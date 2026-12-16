import { initializeApp } from "firebase/app";
import {
  connectAuthEmulator,
  createUserWithEmailAndPassword,
  getAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
  updateProfile,
} from "firebase/auth";
import {
  collection,
  connectFirestoreEmulator,
  doc,
  getCountFromServer,
  getDocFromServer,
  getDocsFromServer,
  getFirestore,
  initializeFirestore,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  terminate,
  writeBatch,
} from "firebase/firestore";
import { getArchive } from "./archive.js";
import { validateRoster } from "../shared/roster.mjs";
import { label, newTournament, parseFee, saveRound, setLock } from "../shared/tournament.mjs";

const local = import.meta.env.VITE_FIREBASE_EMULATORS === "1";
// Public Firebase web app identifiers. Firestore rules authorize each read and write.
const app = initializeApp(
  local
    ? {
        projectId: "demo-playoff-pool",
        apiKey: "demo-key",
        appId: "demo-playoff-pool",
      }
    : {
        apiKey: "AIzaSyDpe_O9jCT8OWuGTV5ZwmKtKxpy1q6WWmM",
        authDomain: "fantasy-football-playoff-b5211.firebaseapp.com",
        projectId: "fantasy-football-playoff-b5211",
        appId: "1:651928014712:web:57fc1e401e6b0756ac428d",
      },
);
const auth = getAuth(app);
if (local) {
  connectAuthEmulator(auth, "http://127.0.0.1:19099", {
    disableWarnings: true,
  });
}

// Discard cached snapshots and listener resume tokens across account changes,
// including when a host signs out and another player joins on the same phone.
function openDatabase() {
  if (!local) return getFirestore(app);
  const emulator = initializeFirestore(app, { experimentalForceLongPolling: true });
  connectFirestoreEmulator(emulator, "127.0.0.1", 18185);
  return emulator;
}
let db = openDatabase();
let signingInOrOut = false;
let sessionId;
onAuthStateChanged(auth, (account) => {
  const id = account?.uid ?? null;
  // Firebase shares its session between tabs. Drop any previous account's
  // rendered tournament if another tab signs in or out.
  if (sessionId !== undefined && id !== sessionId && !signingInOrOut) {
    globalThis.location?.reload();
  }
  sessionId = id;
});

function currentUser() {
  const account = auth.currentUser;
  return (
    account && {
      id: account.uid,
      name: account.displayName || "Player",
      email: account.email,
    }
  );
}

async function dashboard() {
  const user = currentUser();
  if (!user) return { user: null, tournaments: [] };
  const index = await getDocsFromServer(
    query(collection(db, "users", user.id, "pools"), orderBy("joinedAt", "desc")),
  );
  const tournaments = await Promise.all(
    index.docs.map(async ({ id }) => {
      const ref = doc(db, "pools", id);
      const [pool, count] = await Promise.all([
        getDocFromServer(ref),
        getCountFromServer(collection(ref, "entries")),
      ]);
      return { id, ...pool.data(), memberCount: count.data().count };
    }),
  );
  return { user, tournaments };
}

async function accountRequest(path, body) {
  if (path === "/me") return dashboard();
  signingInOrOut = true;
  try {
    if (path === "/logout") await signOut(auth);
    if (path === "/login") await signInWithEmailAndPassword(auth, body.email.trim(), body.password);
    if (path === "/signup") {
      const name = label(body.name, "Your name");
      const { user } = await createUserWithEmailAndPassword(auth, body.email.trim(), body.password);
      await updateProfile(user, { displayName: name });
    }
    await terminate(db);
    db = openDatabase();
  } finally {
    sessionId = auth.currentUser?.uid ?? null;
    signingInOrOut = false;
  }
  return dashboard();
}

const publicFee = (fee) => fee && { amountCents: fee.amountCents, dueDate: fee.dueDate };

async function entryFor(ref, user, body) {
  const teamName = label(body.teamName, "Team name");
  // Firestore Rules lower() folds ASCII. Both writers and rules must derive the same key.
  const key = teamName.replace(/[A-Z]/g, (c) => c.toLowerCase());
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  const hex = Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
  const claim = doc(ref, "names", hex);
  const entry = doc(ref, "entries", user.id);
  return {
    claim,
    entry,
    write(tx) {
      tx.set(claim, { uid: user.id });
      tx.set(entry, { id: user.id, name: user.name, teamName, ready: false });
      tx.set(doc(db, "users", user.id, "pools", ref.id), {
        joinedAt: serverTimestamp(),
      });
    },
  };
}

async function createPool(user, body) {
  const id = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
  const ref = doc(db, "pools", id);
  const {
    name,
    hostId,
    hostName,
    season,
    slots,
    teams,
    locked,
    fee,
    players,
    scores,
    eliminations,
  } = newTournament(user, body, id);
  const entry = await entryFor(ref, user, body);
  const batch = writeBatch(db);
  batch.set(ref, {
    name,
    hostId,
    hostName,
    season,
    slots,
    teams,
    locked,
    fee: publicFee(fee),
  });
  batch.set(doc(ref, "private", "field"), {
    byId: Object.fromEntries(players.map((p) => [p.id, p])),
  });
  batch.set(doc(ref, "private", "results"), {
    scores,
    eliminations,
    started: false,
    instructions: fee?.instructions || "",
  });
  batch.set(doc(ref, "private", "ledger"), { count: 0 });
  entry.write(batch);
  await batch.commit();
  return ref;
}

async function joinPool(ref, user, body) {
  const { entry, claim, write } = await entryFor(ref, user, body);
  await runTransaction(db, async (tx) => {
    const [pool, mine, name] = await Promise.all([tx.get(ref), tx.get(entry), tx.get(claim)]);
    if (mine.exists()) return;
    if (!pool.exists()) throw new Error("Tournament not found. Check your invitation link.");
    if (pool.data().locked) throw new Error("This tournament is locked.");
    if (name.exists()) throw new Error("That team name is taken. Try a different one.");
    write(tx);
  });
}

// Only subscribe to documents the current viewer may see. Hidden rosters
// and other players' payments never need to be sent to the browser.
function sources(ref, userId, pool) {
  const host = pool.hostId === userId;
  return {
    results: doc(ref, "private", "results"),
    entries: collection(ref, "entries"),
    picks: host || pool.locked ? collection(ref, "picks") : doc(ref, "picks", userId),
    payments: host ? collection(ref, "payments") : doc(ref, "payments", userId),
  };
}

function records(snap) {
  const docs = snap.docs ?? (snap.exists() ? [snap] : []);
  return new Map(docs.map((d) => [d.id, d.data()]));
}

function memberView(pool, userId, players, { results, entries, picks, payments }) {
  const { instructions, scores, eliminations, started } = results.data();
  const lineups = records(picks);
  const paid = records(payments);
  const members = entries.docs.map((d) => ({
    ...d.data(),
    picks: lineups.get(d.id)?.picks ?? [],
    ...(userId === pool.hostId || d.id === userId
      ? { paidAt: paid.get(d.id)?.paidAt?.toDate().toISOString() ?? null }
      : {}),
  }));
  return {
    ...pool,
    fee: pool.fee && { ...pool.fee, instructions },
    players,
    scores,
    eliminations,
    started,
    members,
    memberCount: members.length,
  };
}

async function readPool(ref, user) {
  const [snap, entry] = await Promise.all([
    getDocFromServer(ref),
    user && getDocFromServer(doc(ref, "entries", user.id)),
  ]);
  if (!snap.exists()) throw new Error("Tournament not found. Check your invitation link.");
  const pool = { id: ref.id, ...snap.data() };
  if (!entry?.exists()) return { tournament: pool };
  const refs = {
    ...sources(ref, user.id, pool),
    field: doc(ref, "private", "field"),
  };
  const snapshots = await Promise.all(
    Object.entries(refs).map(async ([k, r]) => [
      k,
      await (r.type === "collection" ? getDocsFromServer(r) : getDocFromServer(r)),
    ]),
  );
  if (auth.currentUser?.uid !== user.id) throw new Error("Sign in again to continue.");
  const { field, ...data } = Object.fromEntries(snapshots);
  return {
    tournament: memberView(pool, user.id, Object.values(field.data().byId), data),
  };
}

// Once the screen opens, keep the active tournament live instead of repeatedly
// downloading every member and roster. A lock change swaps the picks query.
export function watchPool(t, userId, update, reload) {
  const ref = doc(db, "pools", t.id);
  const refs = { pool: ref, ...sources(ref, userId, t) };
  const snapshots = {};
  let reloading = false;
  function refresh() {
    if (reloading || auth.currentUser?.uid !== userId) return;
    reloading = true;
    reload();
  }
  const subscriptions = Object.entries(refs).map(([key, r]) =>
    onSnapshot(
      r,
      { includeMetadataChanges: true },
      (snap) => {
        if (
          snap.metadata.fromCache ||
          snap.metadata.hasPendingWrites ||
          reloading ||
          auth.currentUser?.uid !== userId
        )
          return;
        snapshots[key] = snap;
        if (snapshots.pool && snapshots.pool.data()?.locked !== t.locked) return refresh();
        if (Object.keys(snapshots).length === Object.keys(refs).length) {
          update(memberView({ id: t.id, ...snapshots.pool.data() }, userId, t.players, snapshots));
        }
      },
      refresh,
    ),
  );
  return () => subscriptions.forEach((stop) => stop());
}

async function submitRoster(ref, user, body) {
  const [pool, field] = await Promise.all([
    getDocFromServer(ref),
    getDocFromServer(doc(ref, "private", "field")),
  ]);
  if (pool.data().locked) throw new Error("Rosters are locked.");
  const error = validateRoster(
    { ...pool.data(), players: Object.values(field.data().byId) },
    body.picks,
  );
  if (error) throw new Error(error);
  const batch = writeBatch(db);
  batch.set(doc(ref, "picks", user.id), { picks: body.picks });
  batch.update(doc(ref, "entries", user.id), { ready: true });
  await batch.commit();
}

async function hostUpdate(ref, user, action, body) {
  const results = doc(ref, "private", "results");
  const ledger = doc(ref, "private", "ledger");
  // The host is the sole scorekeeper. Only submitted picks can score.
  const picks = action === "round" ? await getDocsFromServer(collection(ref, "picks")) : null;
  await runTransaction(db, async (tx) => {
    const pool = (await tx.get(ref)).data();
    if (user.id !== pool?.hostId) throw new Error("Only the organizer can do that.");
    if (action === "settings") {
      const t = { ...pool, started: (await tx.get(results)).data().started };
      setLock(t, body.locked);
      tx.update(ref, { locked: t.locked });
    } else if (action === "round") {
      const [current, field] = await Promise.all([
        tx.get(results),
        tx.get(doc(ref, "private", "field")),
      ]);
      const t = {
        ...pool,
        ...current.data(),
        players: Object.values(field.data().byId),
        members: picks.docs.map((d) => d.data()),
      };
      saveRound(t, body);
      tx.update(results, {
        scores: t.scores,
        eliminations: t.eliminations,
        started: t.started,
      });
    } else if (action === "fee") {
      const fee = parseFee(body.fee);
      if (fee?.amountCents !== pool.fee?.amountCents && (await tx.get(ledger)).data().count > 0)
        throw new Error("The fee cannot change or be removed while anyone is marked paid.");
      tx.update(ref, { fee: publicFee(fee) });
      tx.update(results, { instructions: fee?.instructions || "" });
    } else if (action === "payment") {
      const { memberId, paid, amountCents } = body;
      if (!pool.fee || amountCents !== pool.fee.amountCents || typeof paid !== "boolean")
        throw new Error("Check the current entry fee before updating payments.");
      const payment = doc(ref, "payments", memberId);
      const [prior, balance] = await Promise.all([tx.get(payment), tx.get(ledger)]);
      if (prior.exists() === paid) return;
      if (paid) tx.set(payment, { paidAt: serverTimestamp() });
      else tx.delete(payment);
      tx.set(ledger, {
        count: balance.data().count + (paid ? 1 : -1),
        memberId,
      });
    } else throw new Error("Unknown host action.");
  });
}

const messages = {
  "auth/email-already-in-use": "That email already has an account. Sign in instead.",
  "auth/invalid-email": "Enter a valid email address.",
  "auth/invalid-credential": "Check your email address and password.",
  "auth/wrong-password": "Check your email address and password.",
  "auth/user-not-found": "Check your email address and password.",
  "auth/too-many-requests": "Too many attempts. Try again later.",
  "auth/weak-password": "Choose a stronger password.",
  "auth/network-request-failed": "Check your connection and try again.",
  "permission-denied": "You don’t have access to that action. Refresh and try again.",
  unavailable: "Check your connection and try again.",
};

export async function firebaseRequest(path, body, method) {
  try {
    if (path === "/archive") return await getArchive();
    await auth.authStateReady();
    if (["/me", "/signup", "/login", "/logout"].includes(path))
      return await accountRequest(path, body);
    const user = currentUser();
    if (!user && method !== "GET") throw new Error("Sign in to continue.");
    if (path === "/tournaments" && method === "POST")
      return await readPool(await createPool(user, body), user);
    const match =
      /^\/tournaments\/([A-Za-z0-9_-]{22})(?:\/(join|roster|settings|round|fee|payment))?$/.exec(
        path,
      );
    if (!match) throw new Error("Check the invitation link and try again.");
    const [, id, action] = match;
    const ref = doc(db, "pools", id);
    if (action === "join" && method === "POST") await joinPool(ref, user, body);
    else if (action === "roster" && method === "PUT") await submitRoster(ref, user, body);
    else if (action && method === "PUT") await hostUpdate(ref, user, action, body);
    else if (action || method !== "GET") throw new Error("Unsupported request.");
    // The active listener receives all edits. A separate read racing it can
    // return the previous version and overwrite a newer snapshot in React.
    if (method === "PUT") return { saved: true };
    return await readPool(ref, user);
  } catch (err) {
    if (!err.code) throw err;
    throw new Error(messages[err.code] || "Could not complete the request. Please try again.");
  }
}
