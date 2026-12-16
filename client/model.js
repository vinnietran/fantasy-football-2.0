import { players, clubs } from "../shared/roster.mjs";
import { toScoreCents, formatScoreFromCents } from "../score-utils.mjs";

export const rounds = [
  ["wildcard", "Wild Card", "WC"],
  ["divisional", "Divisional", "DIV"],
  ["conference", "Conference", "CONF"],
  ["superbowl", "Super Bowl", "SB"],
];
export const labels = Object.fromEntries(rounds.map(([k, v]) => [k, v]));
export const field2025 = [
  "SEA",
  "NE",
  "LAR",
  "DEN",
  "BUF",
  "HOU",
  "CHI",
  "SF",
  "GB",
  "JAX",
  "LAC",
  "CAR",
  "PHI",
  "PIT",
];
export const teamById = Object.fromEntries(clubs.map((t) => [t.id, t]));
export const posName = (pos) => ({ DST: "D/ST", K: "Kicker", FLEX: "Flex" })[pos] || pos;
export const initial = (text) =>
  text
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((s) => s[0])
    .join("")
    .toUpperCase();
export const includes = (value, term) => {
  const normalize = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  return normalize(value).includes(normalize(term));
};
export const format = (cents) => (cents == null ? "—" : formatScoreFromCents(cents));
export const eliminated = (t, team, key) => {
  const idx = rounds.findIndex(([r]) => r === t.eliminations[team]);
  return idx !== -1 && idx < rounds.findIndex(([r]) => r === key);
};
export function sum(values) {
  const scored = values.filter((v) => v != null);
  return scored.length ? scored.reduce((a, b) => a + b, 0) : null;
}
function totals(values) {
  return { ...values, overall: sum(Object.values(values)) };
}
export function standings(t, filter = "overall") {
  const pool = new Map(
    (t.pool ?? t.players ?? players).filter((p) => t.teams.includes(p.team)).map((p) => [p.id, p]),
  );
  const rostered = new Set(t.members.flatMap((m) => m.picks));
  const results = new Map(
    [...pool].map(([id, p]) => {
      const points = totals(
        Object.fromEntries(
          rounds.map(([k]) => {
            const score = t.scores[k]?.[id];
            return [k, score == null || eliminated(t, p.team, k) ? null : toScoreCents(score)];
          }),
        ),
      );
      return [id, { ...p, points }];
    }),
  );
  function rank(list) {
    const score = (item) => item.points[filter] ?? -Infinity;
    let last;
    return list
      .sort(
        (a, b) => score(b) - score(a) || (a.teamName || a.name).localeCompare(b.teamName || b.name),
      )
      .map((row, i, sorted) => {
        if (!i || score(row) !== score(sorted[i - 1])) last = i + 1;
        return { ...row, rank: score(row) === -Infinity ? null : last };
      });
  }
  const teams = rank(
    t.members.map((member) => {
      const roster = member.picks.map((id) => results.get(id)).filter(Boolean);
      const points = totals(
        Object.fromEntries(rounds.map(([k]) => [k, sum(roster.map((p) => p.points[k]))])),
      );
      return { ...member, roster, points };
    }),
  );
  const athletes = rank(
    [...results.values()].filter((p) => t.archive || !t.locked || rostered.has(p.id)),
  );
  return { teams, athletes };
}

export async function request(path, body, method = body ? "POST" : "GET") {
  if (
    import.meta.env?.VITE_FIREBASE_HOSTING === "1" &&
    !(path === "/archive" && import.meta.env.VITE_FIREBASE_EMULATORS === "1")
  ) {
    return (await import("./firebase.js")).firebaseRequest(path, body, method);
  }
  const options = body
    ? {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }
    : { method };
  let res;
  try {
    res = await fetch("/api" + path, options);
  } catch {
    throw new Error("Check your connection and try again.");
  }
  const data = await res.json().catch(() => null);
  if (!data || !res.ok)
    throw new Error(data?.error || "Unable to load tournament data. Please retry.");
  return data;
}
