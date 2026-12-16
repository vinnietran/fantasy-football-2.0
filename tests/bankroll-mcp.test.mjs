import test from "node:test";
import assert from "node:assert/strict";
import { openResultsClient } from "../client/bankroll-mcp.js";

const token = "fixture.test-token";
const selection = { date: "2027-01-17", team: "BUF" };
const reply = (id, result) => ({ jsonrpc: "2.0", id, result });
const ready = () => Response.json(reply(1, { protocolVersion: "2025-11-25" }));
const accepted = () => new Response(null, { status: 202 });
const report = { players: [{ player: "One", actual_fpts: 12.02 }] };
const fetchSequence =
  (...steps) =>
  async () =>
    steps.shift()();

test("only sends the pinned results call, forwarding negotiated headers and closing the session once", async () => {
  const sent = [];
  const fetcher = async (url, options) => {
    sent.push({ url, ...options, message: options.body && JSON.parse(options.body) });
    if (options.method === "DELETE") return new Response(null, { status: 405 });
    const { method, id } = sent.at(-1).message;
    if (method === "initialize")
      return Response.json(reply(id, { protocolVersion: "2025-06-18" }), {
        headers: { "Mcp-Session-Id": "session-A" },
      });
    if (method === "notifications/initialized") return accepted();
    return Response.json(
      reply(id, {
        structuredContent: report,
        content: [{ type: "text", text: "Untrusted prose" }],
      }),
    );
  };
  const client = await openResultsClient(token, { fetcher });
  assert.deepEqual(await client.players(selection), report);
  await client.players({ ...selection, slateId: "0057", sport: "nba", name: "unwanted" });
  await client.close();
  await client.close();
  await assert.rejects(client.players(selection), { name: "AbortError" });
  assert.equal(sent.length, 5);
  for (const [index, request] of sent.entries()) {
    assert.equal(request.url, "https://mcp.bankrollszn.com/mcp");
    assert.equal(request.method, index === 4 ? "DELETE" : "POST");
    assert.equal(request.redirect, "error");
    assert.equal(request.credentials, "omit");
    assert.equal(request.referrerPolicy, "no-referrer");
    assert.equal(request.headers.Authorization, "Bearer " + token);
    assert.equal(request.headers.Accept, "application/json, text/event-stream");
    assert.equal(request.headers["MCP-Protocol-Version"], index ? "2025-06-18" : undefined);
    assert.equal(request.headers["Mcp-Session-Id"], index ? "session-A" : undefined);
    assert.ok(!request.body?.includes(token));
  }
  assert.equal(sent[0].message.method, "initialize");
  assert.equal(sent[0].message.params.protocolVersion, "2025-11-25");
  assert.deepEqual(sent[1].message, { jsonrpc: "2.0", method: "notifications/initialized" });
  const args = { sport: "nfl", view: "players", ...selection, limit: 20 };
  assert.deepEqual(sent[2].message, {
    jsonrpc: "2.0",
    id: 2,
    method: "tools/call",
    params: { name: "invoke_dfs_results", arguments: args },
  });
  assert.deepEqual(sent[3].message.params.arguments, { ...args, slate_id: "0057" });
  assert.equal(sent[3].message.id, 3);
});

test("returns JSON text arrays without a session", async () => {
  const response = () =>
    Response.json(
      reply(2, {
        content: [{ type: "text", text: JSON.stringify(report.players) }],
      }),
    );
  const client = await openResultsClient(token, {
    fetcher: fetchSequence(ready, accepted, response),
  });
  assert.deepEqual(await client.players(selection), report.players);
  await client.close();
});

test(
  "SSE handles split UTF-8, CRLF, empty data and notifications without waiting for EOF",
  { timeout: 2000 },
  async () => {
    let canceled = 0;
    const stream = (text) =>
      new Response(
        new ReadableStream({
          start(controller) {
            for (const byte of new TextEncoder().encode(text))
              controller.enqueue(Uint8Array.of(byte));
          },
          cancel() {
            canceled++;
          },
        }),
        { headers: { "Content-Type": "text/event-stream; charset=utf-8" } },
      );
    const init = () =>
      stream("data: " + JSON.stringify(reply(1, { protocolVersion: "2025-03-26" })) + "\n\n");
    const tool = () =>
      stream(
        ": keepalive\r\n\r\nid: event-1\r\ndata:\r\n\r\n" +
          'data: {"jsonrpc":"2.0","method":"notifications/progress"}\r\n\r\n' +
          'event: message\r\ndata: {"jsonrpc":"2.0","id":2,\r\n' +
          'data: "result":{"structuredContent":{"name":"Renée"}}}\r\n\r\n',
      );
    const client = await openResultsClient(token, { fetcher: fetchSequence(init, accepted, tool) });
    assert.deepEqual(await client.players(selection), { name: "Renée" });
    assert.equal(canceled, 2);
    await client.close();
  },
);

test(
  "cancels before dispatch and mid-stream without exposing cancellation details",
  { timeout: 2000 },
  async () => {
    const controller = new AbortController();
    const { signal } = controller;
    const pending = () =>
      new Response(
        new ReadableStream({
          start() {
            setTimeout(() => controller.abort(token), 5);
          },
        }),
        { headers: { "Content-Type": "text/event-stream" } },
      );
    const client = await openResultsClient(token, {
      signal,
      fetcher: fetchSequence(ready, accepted, pending),
    });
    await assert.rejects(
      client.players(selection),
      (error) => error.name === "AbortError" && !error.message.includes(token),
    );
    let called = false;
    await assert.rejects(
      openResultsClient(token, {
        signal,
        fetcher() {
          called = true;
        },
      }),
      { name: "AbortError" },
    );
    assert.equal(called, false);
  },
);

test("validates protocol and masks all provider and transport errors", async () => {
  const faults = [
    ["reauth", () => new Response(token, { status: 401 })],
    ["scope", () => new Response(token, { status: 403 })],
    ["rate_limit", () => new Response(token, { status: 429 })],
    [
      "network",
      () => {
        throw new Error(token);
      },
    ],
    ["tool", () => Response.json({ jsonrpc: "2.0", id: 2, error: { code: -1, message: token } })],
    [
      "scope",
      () =>
        Response.json(
          reply(2, {
            isError: true,
            content: [{ type: "text", text: "insufficient_scope " + token }],
          }),
        ),
    ],
    [
      "rate_limit",
      () => Response.json(reply(2, { structuredContent: { error: "daily quota " + token } })),
    ],
    ["protocol", () => Response.json(reply(9, { structuredContent: report }))],
    ["protocol", () => Response.json({ id: 2, result: { structuredContent: report } })],
    ["protocol", () => Response.json(reply(2, { content: [{ type: "text", text: token }] }))],
    ["protocol", () => Response.json(reply(2, { structuredContent: "bad" }))],
    [
      "protocol",
      () => new Response("data: {}\n\n", { headers: { "Content-Type": "text/event-stream" } }),
    ],
    ["protocol", () => new Response("<html>unexpected</html>")],
    [
      "protocol",
      () => Response.json(reply(2, { structuredContent: { data: "x".repeat(1024 * 1024) } })),
    ],
  ];
  for (const [code, fault] of faults) {
    const client = await openResultsClient(token, {
      fetcher: fetchSequence(ready, accepted, fault),
    });
    await assert.rejects(
      client.players(selection),
      (error) => error.code === code && !error.message.includes(token),
    );
  }
  await assert.rejects(openResultsClient("bad\nvalue", { fetcher: fetchSequence() }), {
    code: "reauth",
  });
  await assert.rejects(
    openResultsClient(token, {
      fetcher: async () => Response.json(reply(1, { protocolVersion: "unknown" })),
    }),
    { code: "protocol" },
  );
});
