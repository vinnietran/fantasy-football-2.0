import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { ApiError, label } from "../shared/tournament.mjs";

const derive = promisify(scrypt);
const sessionSeconds = 45 * 24 * 60 * 60;
export const randomId = () => randomBytes(16).toString("base64url");
const digest = (value) => createHash("sha256").update(value).digest("hex");

// Bound expensive password checks. The public deployment should also use
// edge rate limits for traffic spread across multiple server processes.
const attempts = new Map();
function checkAttempts(address) {
  const now = Date.now();
  if (attempts.size > 500) {
    for (const [key, entry] of attempts) {
      if (entry.until <= now) attempts.delete(key);
    }
  }
  const current = attempts.get(address);
  if (!current || current.until <= now) {
    attempts.set(address, { count: 1, until: now + 60_000 });
  } else if (++current.count > 30) {
    throw new ApiError(429, "Too many sign-in attempts. Try again in a minute.");
  }
}

function sessionKey(req) {
  const match = /(?:^|;\s*)__session=([a-zA-Z0-9_-]{43})(?:;|$)/.exec(req.headers.cookie || "");
  return match ? digest(match[1]) : null;
}

function cookie(req, token) {
  const https = req.socket.encrypted || req.headers["x-forwarded-proto"] === "https";
  return (
    "__session=" +
    token +
    "; Path=/; HttpOnly; SameSite=Lax; Max-Age=" +
    (token ? sessionSeconds : 0) +
    (https ? "; Secure" : "")
  );
}

export async function currentUser(tx, req) {
  const key = sessionKey(req);
  if (!key) return null;
  const session = await tx.get("sessions", key);
  if (!session || session.expires <= Date.now()) return null;
  return tx.get("accounts", session.account);
}

export function saveUser(tx, user) {
  tx.set("accounts", digest(user.email), user);
}

export async function authenticate(run, req, res, route, body, dashboard) {
  const oldKey = sessionKey(req);
  if (route === "logout") {
    if (oldKey)
      await run(async (tx) => {
        tx.delete("sessions", oldKey);
      });
    res.setHeader("Set-Cookie", cookie(req, ""));
    return dashboard(null, null);
  }

  const signup = route === "signup";
  const name = signup ? label(body.name, "Your name") : null;
  const email = label(body.email, "Email address", 254).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new ApiError(400, "Enter a valid email address.");
  }
  const { password } = body;
  if (typeof password !== "string" || password.length < 8 || password.length > 128) {
    throw new ApiError(400, "Use a password with 8 to 128 characters.");
  }
  checkAttempts(req.socket.remoteAddress);
  const key = digest(email);
  const existing = signup ? null : await run(async (tx) => tx.get("accounts", key));
  // Do equal work even when the email isn't registered. Keep scrypt outside
  // transactions so concurrent joins and score saves aren't blocked.
  const salt = existing?.salt ?? randomId();
  const hash = await derive(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 });
  if (!signup && (!existing || !timingSafeEqual(hash, Buffer.from(existing.hash, "hex")))) {
    throw new ApiError(401, "Email or password is incorrect.");
  }

  const token = randomBytes(32).toString("base64url");
  const data = await run(async (tx) => {
    const saved = await tx.get("accounts", key);
    if (signup && saved)
      throw new ApiError(409, "That email already has an account. Sign in instead.");
    if (!signup && saved?.hash !== existing.hash) throw new ApiError(401, "Please sign in again.");
    const user = saved ?? {
      id: randomId(),
      name,
      email,
      salt,
      hash: hash.toString("hex"),
      tournaments: [],
    };
    const result = await dashboard(tx, user);
    if (signup) saveUser(tx, user);
    if (oldKey) tx.delete("sessions", oldKey);
    tx.set("sessions", digest(token), {
      account: key,
      expires: Date.now() + sessionSeconds * 1000,
    });
    return result;
  });
  res.setHeader("Set-Cookie", cookie(req, token));
  return data;
}
