import test from "node:test";
import assert from "node:assert/strict";
import { archiveUnavailable, convertArchive } from "../shared/history.mjs";
import { getArchive } from "../client/archive.js";
import { standings } from "../client/model.js";

test("the original Firebase numeric types and team aliases keep their point totals", () => {
  const teams = ["Denver", "Broncos"].map((name, i) => ({
    name: "teams/team" + i,
    fields: {
      name: { stringValue: "Entrant " + i },
      roster: {
        arrayValue: {
          values: [name, "Josh Allen"].map((player) => ({
            mapValue: { fields: { player: { stringValue: player } } },
          })),
        },
      },
    },
  }));
  const rounds = [
    {
      name: "scores/divisional",
      fields: {
        entries: {
          arrayValue: {
            values: [
              ["Denver", { integerValue: "-1" }],
              ["Broncos", { integerValue: "-1" }],
              ["Josh Allen", { doubleValue: 24.62 }],
            ].map(([name, score]) => ({
              mapValue: { fields: { name: { stringValue: name }, score } },
            })),
          },
        },
      },
    },
  ];
  const converted = convertArchive(teams, rounds);
  const board = standings(converted);
  assert.equal(converted.archive, true);
  assert.equal(board.athletes.length, 2);
  assert.deepEqual(
    board.teams.map((m) => [m.id, m.points.overall, m.rank]),
    [
      ["team0", 2362, 1],
      ["team1", 2362, 1],
    ],
  );
});

test("the hosted archive retries failed reads and requests only the public fields", async (t) => {
  let available = false;
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const { origin, pathname, searchParams } = new URL(url);
    requests.push({ origin, pathname, searchParams, options });
    if (!available) return new Response(null, { status: 403 });
    const collection = pathname.split("/").pop();
    const page = searchParams.get("pageToken");
    if (collection === "teams") {
      return Response.json({
        documents: [
          {
            name: page ? "teams/b" : "teams/a",
            fields: {
              name: { stringValue: "Entrant" },
              roster: {
                arrayValue: {
                  values: [{ mapValue: { fields: { player: { stringValue: "Josh Allen" } } } }],
                },
              },
            },
          },
        ],
        nextPageToken: page ? undefined : "next",
      });
    }
    return Response.json({
      documents: [{ name: "scores/wildcard", fields: { entries: { arrayValue: { values: [] } } } }],
    });
  });
  await assert.rejects(getArchive, { message: archiveUnavailable });
  available = true;
  const [{ tournament }, cached] = await Promise.all([getArchive(), getArchive()]);
  assert.equal(tournament, cached.tournament);
  assert.equal(tournament.archive, true);
  assert.deepEqual(
    tournament.members.map((m) => m.id),
    ["a", "b"],
  );
  assert.equal(requests.length, 5);
  for (const { origin, pathname, searchParams, options } of requests) {
    assert.equal(origin, "https://firestore.googleapis.com");
    assert.match(pathname, /\/documents\/(teams|scores)$/);
    assert.deepEqual(
      searchParams.getAll("mask.fieldPaths"),
      pathname.endsWith("/teams") ? ["name", "roster"] : ["entries"],
    );
    assert.equal(options.method ?? "GET", "GET");
    assert.equal(options.credentials, "omit");
    assert.equal(options.headers, undefined);
  }
});
