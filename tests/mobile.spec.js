import { test, expect } from "@playwright/test";
import { createHash, randomUUID } from "node:crypto";
import { kickerNames } from "../shared/kickers.mjs";

const button = (page, name) => page.getByRole("button", { name, exact: true });
const emulators = process.env.VITE_FIREBASE_EMULATORS === "1";
const poolName = "January Invitational";
const paymentInstructions = "Include your team name in the memo.";
const feeDue = (page) => page.getByRole("button", { name: /Entry fee due/i });
const feePaid = (page) => page.getByRole("button", { name: /Entry fee paid/i });
const instructionsField = (page) =>
  page.getByRole("textbox", { name: "Payment instructions", exact: true });

async function signOut(page) {
  await button(page, "My tournaments").click();
  await button(page, "Sign out").click();
  await expect(button(page, "Sign in")).toBeVisible();
}

async function signUp(page, name) {
  await page.getByLabel("Your name", { exact: true }).fill(name);
  await page.getByLabel("Email address").fill(`${randomUUID()}@example.test`);
  await page.getByLabel("Password").fill("mobile-test-only");
  await button(page, "Create account").click();
}

async function fillEntryFee(page) {
  await page.getByLabel("Entry fee (USD)", { exact: true }).fill("25.50");
  await page.getByLabel("Due date", { exact: true }).fill("2031-01-07");
  await instructionsField(page).fill(paymentInstructions);
}

async function createPool(host, { trackFees = false } = {}) {
  const ports = new Set();
  if (emulators) host.on("request", (request) => ports.add(new URL(request.url()).port));
  // Keep copied invitations and reminders in the mock even after reloading.
  await host.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        async writeText(value) {
          this.copied = value;
        },
      },
    });
  });
  await host.goto("/");
  await expect(host.getByRole("heading", { name: "Past season" })).toBeVisible();
  await button(host, "Create tournament").click();
  await host.getByLabel("Tournament name").fill(poolName);
  await host.getByLabel("Your team name").fill("Host Team");
  if (trackFees) {
    await button(host, "Track entry fees").click();
    await fillEntryFee(host);
  }
  await button(host, "Choose playoff teams").click();
  await expect(button(host, "Set roster")).toBeDisabled();
  await button(host, "Use 2025 field").click();
  await expect(host.getByText("14 / 14 selected")).toBeVisible();
  await button(host, "Set roster").click();
  await button(host, "Remove FLEX").click();
  await expect(button(host, "Continue")).toBeDisabled();
  await button(host, "Add QB").click();
  await button(host, "Continue").click();
  await signUp(host, "Pool Host");
  const invitation = host.getByRole("dialog", { name: "Invite players" });
  await expect(invitation).toBeVisible();
  if (emulators) {
    // A local API fallback must not silently pass as an SDK test.
    expect(ports).toContain("19099"); // Auth
    expect(ports).toContain("18185"); // Firestore
  }
  const text = await invitation.getByLabel("Invitation text").inputValue();
  expect(text).toContain(poolName);
  if (trackFees) {
    expect(text).toContain("$25.50");
    expect(text).not.toContain(paymentInstructions);
  }
  const link = text.trim().split("\n").at(-1);
  expect(new URL(link).origin).toEqual(new URL(host.url()).origin);
  expect(link).toMatch(/\/join\/[\w-]+$/);
  await button(invitation, "Copy invitation").click();
  expect(await host.evaluate(() => navigator.clipboard.copied)).toBe(text);
  await button(invitation, "Copy link only").click();
  expect(await host.evaluate(() => navigator.clipboard.copied)).toBe(link);
  await button(invitation, "Close").click();
  return link;
}

async function joinPool(page, link, name, { trackFees = false } = {}) {
  if (link) await page.goto(link);
  await expect(page.getByRole("heading", { name: "Join tournament" })).toBeVisible();
  await expect(page.getByText("3 QB", { exact: true })).toBeVisible();
  await expect(page.getByText("2 Flex", { exact: true })).toBeVisible();
  if (trackFees) {
    await expect(page.getByRole("main")).toContainText("$25.50");
    await expect(page.getByRole("main")).not.toContainText(paymentInstructions);
  }
  await signUp(page, name);
  await page.getByLabel("Your team name").fill(name + " Team");
  if (trackFees) await expect(page.getByRole("main")).not.toContainText(paymentInstructions);
  await button(page, "Join tournament").click();
  await expect(page.getByRole("heading", { name: "My roster" })).toBeVisible();
  await expect(button(page, "Invite players")).toHaveCount(0);
  await expect(button(page, "Host")).toHaveCount(0);
}

async function checkTeamConflict(picker, choice, team, existingPick, slot) {
  await expect(choice).toContainText("Team used");
  await expect(choice).toBeEnabled();
  await choice.click();
  const warning = picker.getByRole("alert");
  await expect(warning).toBeInViewport();
  await expect(warning).toContainText(team + " already used");
  await expect(warning).toContainText(existingPick);
  await expect(warning).toContainText(new RegExp("slot " + slot + "\\b", "i"));
}

test("a host shares one link with two players and returning members skip signup", async ({
  page: host,
  browser,
}) => {
  const link = await test.step("Create a pool with three quarterback slots", () =>
    createPool(host));
  // Each invited player has separate cookies and IndexedDB storage.
  const first = await browser.newPage();
  const second = await browser.newPage();
  try {
    await test.step("Join from independent mobile sessions", async () => {
      await Promise.all([joinPool(first, link, "Alex"), joinPool(second, link, "Sam")]);
    });

    const replacement =
      await test.step("Explain a duplicate and allow a same-slot replacement", async () => {
        const picker = first.getByRole("dialog", { name: "Select QB" });
        const search = picker.getByRole("searchbox");
        const bills = picker.getByRole("button", { name: /BUF · QB/ });
        await button(first, "Select QB · Slot 1").click();
        await search.fill("Buffalo Bills");
        const original = await bills.first().locator("strong").innerText();
        await bills.first().click();

        await button(first, "Select QB · Slot 2").click();
        await search.fill("Buffalo Bills");
        await expect(bills.filter({ hasText: original })).toContainText("Team used");
        const alternate = bills.filter({ hasNotText: original }).first();
        await checkTeamConflict(picker, alternate, "Buffalo Bills", original, 1);
        await search.fill("Green Bay Packers");
        await expect(picker.getByRole("alert")).not.toBeVisible();
        await expect(picker.getByRole("button", { name: /GB · QB/ }).first()).toBeVisible();
        await button(picker, "Close").click();
        await expect(button(first, "Select QB · Slot 2")).toBeVisible();
        await expect(first.getByRole("progressbar")).toHaveAttribute("value", "1");

        await button(first, "Change " + original + " · Slot 1").click();
        await search.fill("Buffalo Bills");
        await expect(alternate).not.toContainText("Team used");
        const next = await alternate.locator("strong").innerText();
        await alternate.click();
        await expect(button(first, "Change " + next + " · Slot 1")).toBeVisible();
        await expect(second.getByRole("progressbar")).toHaveAttribute("value", "0");
        return next;
      });

    await test.step("Reuse the link without duplicating an entry or gaining host privileges", async () => {
      await first.goto(link);
      await expect(first.getByRole("heading", { name: /^(My roster|Leaderboard)$/ })).toBeVisible();
      await expect(first.getByRole("heading", { name: "Join tournament" })).toHaveCount(0);
      await expect(button(first, "Create account")).toHaveCount(0);
      await expect(button(first, "Invite players")).toHaveCount(0);
      await expect(button(first, "Host")).toHaveCount(0);
      await button(first.getByRole("navigation"), "My roster").click();
      await expect(first.getByRole("progressbar")).toHaveAttribute("value", "1");
      await expect(button(first, "Change " + replacement + " · Slot 1")).toBeVisible();
    });

    await test.step("The host sees three teams and can reopen the original invitation", async () => {
      if (emulators) await expect(host.getByText("3 teams", { exact: true })).toBeVisible();
      await host.reload();
      await expect(host.getByRole("heading", { name: "Leaderboard" })).toBeVisible();
      await expect(host.getByText("3 teams", { exact: true })).toBeVisible();
      for (const name of ["Host Team", "Alex Team", "Sam Team"]) {
        await expect(host.getByRole("button", { name: new RegExp(name) })).toHaveCount(1);
      }
      await button(host, "Invite players").click();
      // On mobile browsers without clipboard support the exact URL is selected.
      await host.evaluate(() => {
        Object.defineProperty(navigator, "clipboard", { value: undefined });
      });
      await button(host, "Copy link only").click();
      const selected = await host
        .getByLabel("Invitation text")
        .evaluate((input) => input.value.slice(input.selectionStart, input.selectionEnd));
      expect(selected).toBe(link);
      await button(host.getByRole("dialog"), "Close").click();
    });

    await test.step("Only the host can lock rosters and close the invitation", async () => {
      await button(host, "Host").click();
      await button(host, "Lock rosters").click();
      await button(host, "Confirm lock").click();
      await expect(button(host, "Reopen registration")).toBeVisible();
      await expect(button(host, "Invite players")).toHaveCount(0);
      await first.goto(link);
      await button(first.getByRole("navigation"), "My roster").click();
      await expect(first.getByText(/Rosters are locked/)).toBeVisible();
      await expect(button(first, "Reopen registration")).toHaveCount(0);
      await signOut(second);
      await second.goto(link);
      await expect(second.getByRole("heading", { name: "Entries closed" })).toBeVisible();
      await expect(button(second, "Join tournament")).toHaveCount(0);
    });
  } finally {
    await Promise.all([first.close(), second.close()]);
  }
});

test("switching accounts in the same tab clears the host's permissions", async ({ page }) => {
  const link = await createPool(page);
  await signOut(page);
  // Return via history so both accounts use the same running client, with no hard reload.
  await page.goBack();
  await joinPool(page, null, "Taylor");
  await button(page, "Standings").click();
  await expect(page.getByText("2 teams", { exact: true })).toBeVisible();
  await page.goto(link);
  await expect(page.getByRole("heading", { name: "Leaderboard" })).toBeVisible();
  await expect(button(page, "Host")).toHaveCount(0);
});

async function checkTotals(payments, paid, collected, outstanding) {
  await expect(payments.getByText(`${paid} of 3 paid`)).toBeVisible();
  await expect(payments.getByRole("progressbar", { name: "Paid entries" })).toHaveAttribute(
    "value",
    String(paid),
  );
  await expect(payments).toContainText("Collected" + collected);
  await expect(payments).toContainText("Outstanding" + outstanding);
}

test("a host can mark an entry paid and reverse a mistake without exposing other members' statuses", async ({
  page: host,
  browser,
}) => {
  const link = await createPool(host, { trackFees: true });
  const alex = await browser.newPage();
  const sam = await browser.newPage();
  const payments = host.getByRole("dialog", { name: "Payments", exact: true });
  try {
    await test.step("Show the fee before joining and instructions only to members", async () => {
      await Promise.all([
        joinPool(alex, link, "Alex", { trackFees: true }),
        joinPool(sam, link, "Sam", { trackFees: true }),
      ]);
      await expect(feeDue(alex)).toContainText("Jan 7, 2031");
      await feeDue(alex).click();
      await expect(alex.getByText(paymentInstructions)).toBeVisible();
      await feeDue(alex).click();
      await expect(alex.getByText(paymentInstructions)).not.toBeVisible();
      await button(alex, "Standings").click();
      await expect(feeDue(alex)).toBeVisible();
      await expect(button(alex, "Manage payments")).toHaveCount(0);
    });

    await test.step("Copy a private reminder with the correct fee, date and tournament", async () => {
      await host.reload();
      await button(host, "Host").click();
      await button(host, "Manage payments").click();
      await checkTotals(payments, 0, "$0", "$76.50");
      await button(payments, "Reminder for Alex").click();
      const reminder = host.getByRole("dialog", { name: "Payment reminder" });
      const text = await reminder.getByLabel("Payment reminder", { exact: true }).inputValue();
      for (const part of [
        "Hi Alex",
        poolName,
        "$25.50",
        "Jan 7, 2031",
        paymentInstructions,
        host.url(),
      ]) {
        expect(text).toContain(part);
      }
      expect(text).not.toContain("Sam Team");
      await button(reminder, "Copy reminder").click();
      expect(await host.evaluate(() => navigator.clipboard.copied)).toBe(text);
      await button(reminder, "Back to payments").click();
    });

    await test.step("Change only Alex's status and verify it after a refresh", async () => {
      await button(payments, "Mark Alex paid").click();
      await expect(button(payments, "Mark Alex unpaid")).toBeVisible();
      await expect(button(payments, "Mark Sam paid")).toBeVisible();
      await expect(button(payments, "Reminder for Alex")).toHaveCount(0);
      await checkTotals(payments, 1, "$25.50", "$51");
      await button(payments, "Paid 1").click();
      await expect(button(payments, "Mark Sam paid")).toHaveCount(0);
      await expect(button(payments, "Mark Alex unpaid")).toBeVisible();
      await button(payments, "All 3").click();
      await button(payments, "Close").click();
      await button(host, "Edit entry fee").click();
      const editor = host.getByRole("dialog", { name: "Edit entry fee" });
      await expect(editor.getByLabel("Entry fee (USD)", { exact: true })).not.toBeEditable();
      await expect(button(editor, "Remove entry fee")).toHaveCount(0);
      await button(editor, "Close").click();
      await button(host, "Manage payments").click();
      if (emulators) await expect(feePaid(alex)).toBeVisible();
      await Promise.all([alex.reload(), sam.reload()]);
      await expect(feePaid(alex)).toBeVisible();
      await expect(feeDue(sam)).toBeVisible();
      await expect(feePaid(sam)).toHaveCount(0);
      const alexRow = sam.getByRole("button", { name: /Alex Team/ });
      await expect(alexRow).toBeVisible();
      await expect(alexRow).not.toHaveAccessibleName(/\b(paid|unpaid|due)\b/i);
      await expect(sam.getByRole("button", { name: /Mark .+ (un)?paid/i })).toHaveCount(0);
    });

    await test.step("Require confirmation to reverse the payment", async () => {
      await button(payments, "Mark Alex unpaid").click();
      const undo = host.getByRole("dialog", { name: "Undo payment?" });
      await expect(undo).toContainText("Alex Team");
      await button(undo, "Confirm unpaid").click();
      await expect(button(payments, "Mark Alex paid")).toBeVisible();
      await checkTotals(payments, 0, "$0", "$76.50");
      await button(payments, "Close").click();
      if (emulators) await expect(feeDue(alex)).toBeVisible();
      await alex.reload();
      await expect(feeDue(alex)).toBeVisible();
      await expect(feePaid(alex)).toHaveCount(0);
    });
  } finally {
    await Promise.all([alex.close(), sam.close()]);
  }
});

test("a host can enable payment tracking later and update the deadline", async ({ page }) => {
  await createPool(page);
  await expect(feeDue(page)).toHaveCount(0);
  await button(page, "Host").click();
  await button(page, "Set entry fee").click();
  await fillEntryFee(page);
  await button(page, "Save entry fee").click();
  await button(page, "Edit entry fee").click();
  const deadline = page.getByLabel("Due date", { exact: true });
  await expect(deadline).toHaveValue("2031-01-07");
  await deadline.fill("2031-01-14");
  await button(page, "Save entry fee").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByText(/Due Jan 14, 2031/)).toBeVisible();
  await page.reload();
  await button(page, "Host").click();
  await button(page, "Edit entry fee").click();
  await expect(deadline).toHaveValue("2031-01-14");
  await expect(instructionsField(page)).toHaveValue(paymentInstructions);
  await button(page, "Remove entry fee").click();
  await button(page, "Confirm removal").click();
  await expect(button(page, "Set entry fee")).toBeVisible();
  await button(page, "Standings").click();
  await expect(feeDue(page)).toHaveCount(0);
});

async function fillRoster(page) {
  await createPool(page);
  await button(page.getByRole("navigation"), "My roster").click();
  await expect(button(page, "Submit roster · 0/14")).toBeDisabled();

  // Pick from the live catalog so the test survives changes to player names.
  const clubs = [
    "BUF",
    "NE",
    "PHI",
    "DEN",
    "JAX",
    "LAR",
    "SEA",
    "PIT",
    "CHI",
    "SF",
    "CAR",
    "HOU",
    "GB",
    "LAC",
  ];
  const picks = {};
  await test.step("Choose one eligible pick for each NFL team", async () => {
    for (const [i, team] of clubs.entries()) {
      await page.getByRole("button", { name: new RegExp(`^Select .+ · Slot ${i + 1}$`) }).click();
      const picker = page.getByRole("dialog");
      await picker.getByRole("searchbox").fill(team);
      const choice = picker.getByRole("button", { name: new RegExp(`\\b${team} · `) }).first();
      picks[team] = await choice.locator("strong").innerText();
      await choice.click();
    }
  });
  return picks;
}

async function submitAndLock(page) {
  await button(page, "Submit roster · 14/14").click();
  await expect(page.getByRole("heading", { name: "Leaderboard" })).toBeVisible();
  await button(page, "Host").click();
  await expect(page.getByText("1 of 1 rosters submitted")).toBeVisible();
  await button(page, "Lock rosters").click();
  await button(page, "Confirm lock").click();
  await expect(button(page, "Reopen registration")).toBeVisible();
}

test("the host can import a round, fill a missing score and retire a team without erasing points", async ({
  page,
}) => {
  const { BUF: quarterback } = await fillRoster(page);

  await test.step("A kicker reserves its team when replacing an existing defense", async () => {
    const defense = button(page, "Change Chargers Defense · Slot 14");
    await defense.click();
    const picker = page.getByRole("dialog");
    await picker.getByRole("searchbox").fill("Green Bay Packers");
    const choice = picker.getByRole("button", { name: /Packers Defense/ });
    await checkTeamConflict(picker, choice, "Green Bay Packers", "Packers Kicking", 13);
    await button(picker, "Close").click();
    await expect(defense).toBeVisible();
    await expect(button(page, "Change Packers Kicking · Slot 13")).toBeVisible();
  });

  await test.step("Submit the unchanged roster and lock entries", () => submitAndLock(page));

  const qb = page.getByLabel(quarterback + " points");
  const defense = page.getByLabel("Chargers Defense points");
  const kicker = page.getByLabel("Packers Kicking points");
  await test.step("Use actual scores, keep blanks editable and eliminate Buffalo", async () => {
    await expect(
      page.getByText("Roster · " + kickerNames.GB.join(", "), { exact: true }),
    ).toBeVisible();
    await page.getByLabel("Import BankrollSZN CSV").setInputFiles({
      name: "wildcard.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(
        [
          "player,team,pos,proj_fpts,actual_fpts",
          `"${quarterback}",BUF,QB,99,20.26`,
          "LAC DST,LAC,DST,99,-2",
          "GB K,GB,K,99,",
        ].join("\n"),
      ),
    });
    await expect(qb).toHaveValue("20.26");
    await expect(defense).toHaveValue("-2");
    await expect(kicker).toHaveValue("");
    await page.getByLabel("Import BankrollSZN CSV").setInputFiles({
      name: "kickers.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(
        [
          "player,team,pos,actual_fpts",
          kickerNames.GB[0] + ",GB,,4",
          "New Replacement,GB,PK,3",
          "New Replacement,GB,PK,3",
        ].join("\n"),
      ),
    });
    await expect(kicker).toHaveValue("7");
    const contributors = page.getByText(kickerNames.GB[0] + " (4) + New Replacement (3)", {
      exact: true,
    });
    await expect(contributors).toBeVisible();
    await kicker.fill("8");
    await expect(contributors).toHaveCount(0);
    await kicker.fill("7");
    await page.getByText("Eliminated teams (0)").click();
    await button(page, "Buffalo Bills").click();
    await button(page, "Publish Wild Card scores").click();
    await expect(page.getByText("Wild Card saved")).toBeVisible();
    await expect(button(page, "Reopen registration")).toHaveCount(0);
  });

  await test.step("Publish the next round and verify saved totals after refresh", async () => {
    await page.getByLabel("Round").selectOption("divisional");
    await expect(qb).toHaveCount(0);
    await expect(defense).toHaveValue("");
    await defense.fill("12");
    await button(page, "Publish Divisional scores").click();
    await expect(page.getByText("Divisional saved")).toBeVisible();
    await page.reload();
    const entry = page.getByRole("button", { name: /Host Team/ });
    await expect(entry).toContainText("37.26");
    await page.getByLabel("Round").selectOption("wildcard");
    await expect(entry).toContainText("25.26");
    await page.getByLabel("Round").selectOption("divisional");
    await expect(entry).toContainText("12.00");
    await entry.click();
    const roster = page.getByRole("dialog", { name: "Team roster" });
    await expect(roster.getByRole("button", { name: /BUF · QB/ })).toContainText("Out");
    await roster.getByLabel("Round").selectOption("wildcard");
    await expect(roster.getByRole("button", { name: /BUF · QB/ })).toContainText("20.26");
  });
});

async function mockBankroll(page, origin, browserName) {
  const provider = "https://mcp.bankrollszn.com";
  const callback = new URL("/bankrollszn/callback", origin);
  const headers = {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type, MCP-Protocol-Version",
  };
  const mock = { rows: {}, calls: [] };
  let callsToday = 80;
  // Intercept the whole provider origin. Unexpected paths and methods fail closed.
  await page.context().route(provider + "/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname === "/authorize" && request.method() === "GET") {
      mock.authorization = Object.fromEntries(url.searchParams);
      callback.search = new URLSearchParams({
        code: "fake",
        state: mock.authorization.state,
        iss: provider,
      });
      // WebKit's Playwright driver rejects route.fulfill with a 3xx status.
      if (browserName === "webkit") {
        return route.fulfill({
          contentType: "text/html",
          body: `<script>location.replace(${JSON.stringify(callback.href)})</script>`,
        });
      }
      return route.fulfill({ status: 302, headers: { Location: callback.href } });
    }
    if (!["/token", "/mcp"].includes(url.pathname)) return route.abort();
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    if (request.method() !== "POST") return route.abort();
    if (url.pathname === "/token") {
      mock.grant = Object.fromEntries(new URLSearchParams(request.postData()));
      return route.fulfill({
        headers,
        json: { access_token: "fake-token", token_type: "Bearer", expires_in: 3600 },
      });
    }
    if (request.headers().authorization !== "Bearer fake-token") return route.abort();
    const message = request.postDataJSON();
    mock.calls.push(message);
    const reply = (result) =>
      route.fulfill({ headers, json: { jsonrpc: "2.0", id: message.id, result } });
    if (message.method === "initialize") {
      return reply({
        protocolVersion: "2025-11-25",
        capabilities: { tools: {} },
        serverInfo: { name: "results-fixture", version: "1" },
      });
    }
    if (message.method === "notifications/initialized")
      return route.fulfill({ status: 202, headers });
    if (message.method !== "tools/call") return route.abort();
    if (message.params.name !== "dfs_results") return route.abort();
    const { team, date, position } = message.params.arguments;
    const rows = mock.rows[position ? team + "." + position : team] ?? [];
    const truncated = team === "DEN" && !position;
    callsToday++;
    const results = {
      sport: "nfl",
      date,
      view: "players",
      rows_total: rows.length + (truncated ? 1 : 0),
      truncated_by_plan: truncated,
      usage: { daily_limit: 100, calls_today: callsToday, questions_left_today: 100 - callsToday },
      data: rows.map((row) => ({ slate_id: "157848", ...row })),
    };
    return reply({ content: [{ type: "text", text: JSON.stringify(results) }] });
  });
  await page
    .context()
    .addCookies([
      { name: "mock_bankroll", value: "1", url: origin, httpOnly: true, sameSite: "Lax" },
    ]);
  return mock;
}

test("BankrollSZN sign-in and score preview only update the host's draft", async ({
  page,
  baseURL,
  browserName,
}) => {
  const mock = await mockBankroll(page, baseURL, browserName);
  const picks = await fillRoster(page);
  await submitAndLock(page);
  mock.rows = {
    BUF: [{ player: picks.BUF, team: "BUF", pos: "QB", proj: 12.1, actual: 20.26 }],
    NE: [{ player: picks.NE, team: "NE", pos: "QB", proj: 9, actual: 0 }],
    DEN: Array.from({ length: 20 }, (_, i) => ({
      player: "Receiver " + i,
      team: "DEN",
      pos: "WR",
      actual: 10,
    })),
    "DEN.RB": [{ player: picks.DEN, team: "DEN", pos: "RB", actual: 3.5 }],
    LAC: [{ player: "LAC DST", team: "LAC", pos: "DST", proj: 7, actual: -2 }],
  };
  const score = (team) => page.getByLabel(picks[team] + " points", { exact: true });
  await test.step("Return from authorization to the same tournament with the draft intact", async () => {
    const tournament = page.url();
    await score("PHI").fill("4.5");
    await score("NE").fill("1");
    await button(page, "Connect BankrollSZN").click();
    await expect(page.getByLabel("Slate date")).toBeVisible();
    await expect(page).toHaveURL(tournament);
    const client = {
      client_id: "playwright_client",
      redirect_uri: baseURL + "/bankrollszn/callback",
    };
    expect(mock.grant).toMatchObject({ ...client, grant_type: "authorization_code", code: "fake" });
    expect(mock.authorization).toMatchObject({
      ...client,
      response_type: "code",
      state: expect.any(String),
      code_challenge_method: "S256",
      code_challenge: createHash("sha256").update(mock.grant.code_verifier).digest("base64url"),
    });
    await expect(score("PHI")).toHaveValue("4.5");
  });

  const panel = page.getByRole("region", { name: "BankrollSZN scores" });
  await test.step("Preview one NFL results query per team before applying scores", async () => {
    const date = "2026-12-13";
    await page.getByLabel("Slate date").fill(date);
    await expect(page.getByLabel("Slate ID")).toHaveValue("");
    await expect(panel).toContainText("14 requests");
    await button(page, "Fetch scores").click();
    await expect(button(page, "Apply scores")).toBeVisible();
    await expect(panel).toContainText("6 of 100 requests left");
    await expect(panel.getByText("BankrollSZN", { exact: true })).toBeVisible();
    await expect(panel.getByRole("status")).toContainText("3 of 14 scores matched");
    await expect(panel.getByText("Kicker scores unavailable")).toBeVisible();
    await expect(
      panel.getByText("Roster · " + kickerNames.GB.join(", "), { exact: true }),
    ).toBeVisible();
    const [init, ready, ...calls] = mock.calls;
    expect(init).toMatchObject({ method: "initialize", params: { protocolVersion: "2025-11-25" } });
    expect(ready.method).toBe("notifications/initialized");
    const teams = Object.keys(picks).map((team) => (team === "LAR" ? "LA" : team));
    expect(calls.map((c) => c.params.arguments.team).sort()).toEqual(teams.sort());
    for (const { method, params } of calls) {
      expect(method).toBe("tools/call");
      expect(params.name).toBe("dfs_results");
      expect(params.arguments).toEqual({
        sport: "nfl",
        view: "players",
        team: params.arguments.team,
        date,
        limit: 20,
      });
    }
    await expect(score("BUF")).toHaveValue("");
    await expect(score("NE")).toHaveValue("1");
  });

  await test.step("Block requests over budget and reuse the original results", async () => {
    const requests = mock.calls.length;
    const slate = page.getByLabel("Slate ID");
    await slate.fill("157849");
    await expect(button(page, "Fetch scores")).toBeDisabled();
    await expect(button(page, "Apply scores")).toHaveCount(0);
    await slate.fill("");
    await button(page, "Use saved results").click();
    await expect(panel.getByRole("status")).toContainText("3 of 14 scores matched");
    await expect(panel).toContainText("6 of 100 requests left");
    expect(mock.calls).toHaveLength(requests);
  });

  await test.step("Use one extra request for the missing position on a limited team", async () => {
    await expect(panel).toContainText("No results on this slate for");
    await expect(panel).toContainText("limited the team results for DEN");
    await button(page, "Check missing positions · 1 request").click();
    await expect(panel.getByRole("status")).toContainText("4 of 14 scores matched");
    await expect(panel).toContainText("5 of 100 requests left");
    const checks = mock.calls.filter((call) => call.params?.arguments?.position);
    expect(checks).toHaveLength(1);
    expect(checks[0].params.arguments).toMatchObject({
      team: "DEN",
      position: "RB",
      slate_id: "157848",
    });
    await expect(button(page, "Check missing positions · 1 request")).toHaveCount(0);
    await expect(score("DEN")).toHaveValue("");
  });

  await test.step("Apply only the matched scores to the draft", async () => {
    const replace = panel.getByRole("checkbox", { name: "Replace 1 existing score" });
    await expect(replace).not.toBeChecked();
    await replace.check();
    await button(page, "Apply scores").click();
    await expect(score("BUF")).toHaveValue("20.26");
    await expect(score("NE")).toHaveValue("0");
    await expect(score("DEN")).toHaveValue("3.5");
    await expect(score("LAC")).toHaveValue("-2");
    await expect(score("GB")).toHaveValue("");
    await expect(score("PHI")).toHaveValue("4.5");
    await expect(page.getByText(/BankrollSZN scores applied to the draft/)).toBeVisible();
  });

  await test.step("Confirm the round has not been published", async () => {
    await expect(button(page, "Publish Wild Card scores")).toBeEnabled();
    await page.reload();
    await button(page, "Host").click();
    await expect(button(page, "Reopen registration")).toBeVisible();
    await expect(score("BUF")).toHaveValue("");
  });
});
