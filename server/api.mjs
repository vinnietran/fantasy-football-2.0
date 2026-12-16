import { validateRoster } from "../shared/roster.mjs";
import {
  ApiError,
  addMember,
  isObject,
  newTournament,
  saveRound,
  setFee,
  setLock,
  setPayment,
} from "../shared/tournament.mjs";
import { authenticate, currentUser, randomId, saveUser } from "./auth.mjs";
import { createStore } from "./store.mjs";

function summary({ id, name, hostId, hostName, locked, members }) {
  return { id, name, hostId, hostName, locked, memberCount: members.length };
}

async function dashboard(tx, user) {
  if (!user) return { user: null, tournaments: [] };
  const { id, name, email } = user;
  const records = await Promise.all(user.tournaments.map((key) => tx.get("tournaments", key)));
  return { user: { id, name, email }, tournaments: records.filter(Boolean).map(summary) };
}

// An invite link identifies a tournament, never a user or a host permission.
function view(t, user) {
  const { slots, teams, season, scores, eliminations, fee = null } = t;
  const tournament = {
    ...summary(t),
    slots,
    teams,
    season,
    players: t.players,
    fee: fee && { amountCents: fee.amountCents, dueDate: fee.dueDate },
  };
  if (user && t.members.some((m) => m.id === user.id)) {
    tournament.fee = fee;
    tournament.scores = scores;
    tournament.started = Boolean(t.started);
    tournament.eliminations = eliminations;
    tournament.members = t.members.map((member) => {
      // Locking reveals lineups. A member's payment stays private to them and the host.
      const privateAccess = user.id === t.hostId || user.id === member.id;
      return {
        id: member.id,
        name: member.name,
        teamName: member.teamName,
        ready: member.picks.length === slots.length,
        picks: t.locked || privateAccess ? member.picks : [],
        ...(privateAccess && { paidAt: member.paidAt ?? null }),
      };
    });
  }
  return { tournament };
}

function join(tx, t, user, body) {
  addMember(t, user, body);
  user.tournaments.unshift(t.id);
  saveUser(tx, user);
}

async function handle(tx, req, path, body) {
  const user = await currentUser(tx, req);
  const method = req.method;
  if (method === "GET" && path === "/api/me") return dashboard(tx, user);
  if (method !== "GET" && !user) throw new ApiError(401, "Sign in to continue.");

  if (method === "POST" && path === "/api/tournaments") {
    const t = newTournament(user, body, randomId());
    join(tx, t, user, body);
    tx.set("tournaments", t.id, t);
    return view(t, user);
  }
  const match =
    /^\/api\/tournaments\/([A-Za-z0-9_-]{22})(?:\/(join|roster|settings|round|fee|payment))?$/.exec(
      path,
    );
  if (!match) throw new ApiError(404, "Check the invitation link and try again.");
  const [, id, action] = match;
  const t = await tx.get("tournaments", id);
  if (!t) throw new ApiError(404, "Tournament not found. Check your invitation link.");
  if (method === "GET" && !action) return view(t, user);

  const member = t.members.find((m) => m.id === user?.id);
  if (method === "POST" && action === "join") {
    if (member) return view(t, user);
    join(tx, t, user, body);
  } else if (method === "PUT" && action === "roster") {
    if (!member) throw new ApiError(403, "Join the tournament to submit a roster.");
    if (t.locked) throw new ApiError(409, "Rosters are locked.");
    const error = validateRoster(t, body.picks);
    if (error) throw new ApiError(400, error);
    member.picks = body.picks;
  } else if (method === "PUT" && ["settings", "round", "fee", "payment"].includes(action)) {
    if (t.hostId !== user.id) throw new ApiError(403, "Only the organizer can do that.");
    if (action === "settings") setLock(t, body.locked);
    else if (action === "fee") setFee(t, body);
    else if (action === "payment") setPayment(t, body);
    else saveRound(t, body);
  } else {
    throw new ApiError(405, "Unsupported request.");
  }
  tx.set("tournaments", id, t);
  return view(t, user);
}

async function readBody(req) {
  if (!/^application\/json(?:;|$)/i.test(req.headers["content-type"] || "")) {
    throw new ApiError(415, "Expected a JSON request.");
  }
  const chunks = [];
  let length = 0;
  for await (const chunk of req) {
    length += chunk.length;
    if (length > 64 * 1024) throw new ApiError(413, "Request too large.");
    chunks.push(chunk);
  }
  let body;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  } catch {
    throw new ApiError(400, "Invalid JSON.");
  }
  if (!isObject(body)) throw new ApiError(400, "Expected a JSON object.");
  return body;
}

export function createApi(run = createStore()) {
  return async function api(req, res) {
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    try {
      const origin = req.headers.origin;
      if (
        req.headers["sec-fetch-site"] === "cross-site" ||
        (origin && (!URL.canParse(origin) || new URL(origin).host !== req.headers.host))
      ) {
        throw new ApiError(403, "Use the same site to make requests.");
      }
      const path = new URL(req.url, "http://localhost").pathname;
      const body = req.method === "GET" ? null : await readBody(req);
      const auth = req.method === "POST" && /^\/api\/(signup|login|logout)$/.exec(path);
      const result = auth
        ? await authenticate(run, req, res, auth[1], body, dashboard)
        : await run((tx) => handle(tx, req, path, body));
      res.end(JSON.stringify(result));
    } catch (error) {
      const expected = error instanceof ApiError;
      if (!expected) console.error("Tournament API failed", error.code ?? error.name);
      res.statusCode = expected ? error.status : 500;
      res.end(
        JSON.stringify({
          error: expected ? error.message : "Could not complete the request. Try again.",
        }),
      );
    }
  };
}

export const api = createApi();
