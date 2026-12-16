import { defaultSlots } from "./roster.mjs";
import metadata from "./archive-players.json" with { type: "json" };

// Only the original tracker's two public collections are part of the archive.
const url =
  "https://firestore.googleapis.com/v1/projects/fantasy-football-playoff-b5211/databases/(default)/documents/";

async function list(collection, fields) {
  const query = new URLSearchParams({ pageSize: "200" });
  for (const field of fields) query.append("mask.fieldPaths", field);
  const rows = [];
  const signal = AbortSignal.timeout(10000);
  while (true) {
    const res = await fetch(url + collection + "?" + query, { credentials: "omit", signal });
    if (!res.ok) throw new Error("Archive unavailable");
    const { documents = [], nextPageToken } = await res.json();
    rows.push(...documents);
    if (!nextPageToken) break;
    query.set("pageToken", nextPageToken);
  }
  if (!rows.length) throw new Error("Incomplete archive");
  return rows;
}

export async function readArchive() {
  const [teams, rounds] = await Promise.all([
    list("teams", ["name", "roster"]),
    list("scores", ["entries"]),
  ]);
  return convertArchive(teams, rounds);
}

export function convertArchive(teams, rounds) {
  const pool = new Map();
  function key(name) {
    const [team, pos, espn] = Object.hasOwn(metadata, name) ? metadata[name] : ["", "", ""];
    const id = pos === "DST" || pos === "K" ? team + "-" + pos : name.trim().toLowerCase();
    const label = pos === "DST" ? team + " Defense" : name;
    pool.set(id, { id, team, name: label, pos, espn });
    return id;
  }
  const members = teams.map(({ name, fields }) => ({
    id: name.split("/").pop(),
    teamName: fields.name.stringValue,
    name: "",
    picks: fields.roster.arrayValue.values.map((v) => key(v.mapValue.fields.player.stringValue)),
  }));
  const scores = Object.fromEntries(
    rounds.map(({ name, fields }) => [
      name.split("/").pop(),
      Object.fromEntries(
        fields.entries.arrayValue.values.map((row) => {
          const { name, score } = row.mapValue.fields;
          return [key(name.stringValue), Number(score.integerValue ?? score.doubleValue)];
        }),
      ),
    ]),
  );
  const poolList = Array.from(pool.values());
  return {
    id: "archive",
    name: "Playoff Challenge",
    season: 2025,
    slots: defaultSlots,
    hostName: "",
    locked: true,
    archive: true,
    members,
    memberCount: members.length,
    scores,
    teams: [...new Set(poolList.map((p) => p.team))],
    pool: poolList,
    eliminations: {
      CAR: "wildcard",
      GB: "wildcard",
      JAX: "wildcard",
      PHI: "wildcard",
      LAC: "wildcard",
      PIT: "wildcard",
      BUF: "divisional",
      SF: "divisional",
      HOU: "divisional",
      CHI: "divisional",
      DEN: "conference",
      LAR: "conference",
      NE: "superbowl",
    },
  };
}

export const archiveUnavailable =
  "The archived standings are unavailable. You can still start a new tournament.";
