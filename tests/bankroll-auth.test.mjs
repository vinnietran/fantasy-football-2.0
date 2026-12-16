import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  beginAuthorization,
  takeCallback,
  completeAuthorization,
} from "../client/bankroll-auth.js";

const provider = "https://mcp.bankrollszn.com";
const origin = "https://fantasy-football-playoff-b5211.web.app";
const draft = {
  poolId: "1234567890123456789012",
  hostId: "exampleHost",
  round: "conference",
  points: { abc: 5 },
  lost: ["SEA"],
};

async function start() {
  const entries = new Map();
  let url;
  const browser = {
    location: {
      origin,
      assign(value) {
        url = new URL(value);
      },
    },
    sessionStorage: {
      setItem: (k, v) => entries.set(k, v),
      getItem: (k) => entries.get(k),
      removeItem: (k) => entries.delete(k),
    },
    history: {
      replaceState(_, __, value) {
        browser.cleared = value;
      },
    },
  };
  await beginAuthorization(draft, browser);
  const request = url.searchParams;
  const params = new URLSearchParams({
    state: request.get("state"),
    code: "example-code",
    iss: provider,
  });
  browser.location.pathname = "/bankrollszn/callback";
  function take() {
    browser.location.search = "?" + params;
    return takeCallback(browser);
  }
  return { entries, url, request, params, take, browser };
}

test("BankrollSZN PKCE binds one private draft to one host and one return", async () => {
  const { entries, url, request, take, browser } = await start();
  assert.equal(url.origin + url.pathname, provider + "/authorize");
  assert.equal(request.get("code_challenge_method"), "S256");
  assert.equal(request.get("redirect_uri"), origin + "/bankrollszn/callback");
  assert.equal(request.get("resource"), provider + "/mcp");
  for (const field of [draft.poolId, draft.hostId, draft.round, "verifier", "example-code"])
    assert(!url.href.includes(field));
  const result = take();
  assert.deepEqual(result.context, draft);
  assert.equal(browser.cleared, "/");
  assert.equal(entries.size, 0);
  assert(take().error);
  let calls = 0;
  const token = await completeAuthorization(result, draft.hostId, async (path, options) => {
    calls++;
    assert.equal(path, provider + "/token");
    assert.equal(options.method, "POST");
    assert.equal(options.redirect, "error");
    assert.equal(options.credentials, "omit");
    const body = options.body;
    assert.equal(body.get("code"), "example-code");
    assert.equal(body.get("redirect_uri"), request.get("redirect_uri"));
    assert.equal(body.get("client_id"), request.get("client_id"));
    assert.equal(
      createHash("sha256").update(body.get("code_verifier")).digest("base64url"),
      request.get("code_challenge"),
    );
    return Response.json({
      access_token: "test",
      token_type: "bearer",
      expires_in: 3600,
      refresh_token: "ignore",
    });
  });
  assert.equal(calls, 1);
  assert.ok(token.expires > Date.now());
  assert.deepEqual(Object.keys(token).sort(), ["expires", "hostId", "token"]);
  assert.equal(entries.size, 0);
});

test("Reject wrong state, issuer, expired requests, duplicate code, denial and account switch before exchange", async () => {
  const attempts = [
    ({ params }) => params.set("state", "wrong"),
    ({ params }) => params.set("iss", "https://example.com"),
    ({ params }) => params.append("code", "another-code"),
    ({ params }) => params.set("error", "access_denied"),
    ({ entries }) => {
      const [[key, value]] = entries;
      entries.set(key, JSON.stringify({ ...JSON.parse(value), created: 0 }));
    },
    () => {},
  ];
  for (const [i, mutate] of attempts.entries()) {
    const state = await start();
    mutate(state);
    const result = state.take();
    let called = false;
    await assert.rejects(
      completeAuthorization(
        result,
        i === attempts.length - 1 ? "other" : draft.hostId,
        async () => {
          called = true;
        },
      ),
    );
    assert.equal(called, false);
    assert.equal(state.browser.cleared, "/");
    assert.equal(state.entries.size, 0);
  }
});

test("Keep provider errors out of the UI and reject invalid token responses", async () => {
  for (const data of [
    { error: "private error" },
    { token_type: "other", access_token: "private" },
    { token_type: "Bearer", access_token: "private", expires_in: 0 },
  ]) {
    await assert.rejects(
      completeAuthorization((await start()).take(), draft.hostId, async () => Response.json(data)),
      /sign-in could not finish/,
    );
  }
});
