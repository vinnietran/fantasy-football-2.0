import test from "node:test";
import assert from "node:assert/strict";
import {
  displayDate,
  dueLabel,
  feeDraft,
  feeLine,
  money,
  paymentSummary,
  readFee,
  reminder,
} from "../client/fees.js";

test("amounts preserve cents and reject invalid and partial monetary values", () => {
  for (const [amount, cents] of [
    ["25", 2500],
    ["0.29", 29],
    [".01", 1],
    ["100.1", 10010],
    ["999999.99", 99999999],
  ]) {
    const fee = readFee({ ...feeDraft(), amount });
    assert.equal(fee.amountCents, cents);
    assert.deepEqual(readFee(feeDraft(fee)), fee);
  }
  for (const amount of ["", "0", "-20", "3.888", "1e2", "1000000", "1,000", "$25"]) {
    assert.throws(() => readFee({ ...feeDraft(), amount }));
  }
  assert.equal(money(0), "$0");
  assert.equal(money(100000), "$1,000");
  assert.equal(money(150), "$1.50");
});

test("fee dates stay on the selected calendar day through local midnight", () => {
  const due = "2027-01-07";
  assert.equal(dueLabel("", new Date()), "");
  assert.equal(displayDate(due), "Jan 7, 2027");
  assert.equal(dueLabel(due, new Date(2027, 0, 6, 23, 59)), "Due Jan 7, 2027");
  assert.equal(dueLabel(due, new Date(2027, 0, 7, 0, 0)), "Due today");
  assert.equal(dueLabel(due, new Date(2027, 0, 8, 0, 0)), "Overdue since Jan 7, 2027");
});

test("collected and outstanding include the host and reminders address just one player", () => {
  const tournament = {
    id: "test",
    name: "Playoff Challenge",
    fee: { amountCents: 1005, dueDate: "", instructions: "Include your team name." },
    members: [
      { name: "Morgan", paidAt: "2026-12-16T14:00:00.000Z" },
      { name: "Jamie", paidAt: null },
      { name: "Robin" },
    ],
  };
  assert.deepEqual(paymentSummary(tournament), {
    paid: 1,
    unpaid: 2,
    collected: 1005,
    outstanding: 2010,
  });
  const msg = reminder(tournament, tournament.members[1], "https://example.test");
  assert.match(msg, /Hi Jamie/);
  assert.ok(msg.includes("$10.05"));
  assert.ok(msg.includes(tournament.fee.instructions));
  assert.ok(msg.endsWith("https://example.test/t/test"));
  assert.doesNotMatch(msg, /Robin|Morgan|Invalid Date/);
  assert.equal(feeLine(tournament.fee), "$10.05 entry fee");
});
