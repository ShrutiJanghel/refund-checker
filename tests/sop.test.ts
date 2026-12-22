import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { evaluateRefund, validateRequest, type Decision, type RefundRequest } from "../src/sop.js";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

interface Case {
  name: string;
  request: RefundRequest;
  decision: Decision;
  reason: string;
}

const cases: Case[] = [
  {
    name: "rejects purchases older than 7 days",
    request: { daysSincePurchase: 9, hasBill: true, isOpened: false, amount: 100, paidBy: "cash" },
    decision: "REJECT",
    reason: "Rejected: purchase was 9 days ago (limit: 7 days).",
  },
  {
    name: "rejects when no bill is shown",
    request: { daysSincePurchase: 3, hasBill: false, isOpened: false, amount: 100, paidBy: "upi" },
    decision: "REJECT",
    reason: "Rejected: no bill was shown.",
  },
  {
    name: "rejects opened items",
    request: { daysSincePurchase: 3, hasBill: true, isOpened: true, amount: 100, paidBy: "cash" },
    decision: "REJECT",
    reason: "Rejected: the item has been opened.",
  },
  {
    name: "a rejection beats manager approval",
    request: { daysSincePurchase: 9, hasBill: false, isOpened: true, amount: 900, paidBy: "upi" },
    decision: "REJECT",
    reason: "Rejected: purchase was 9 days ago (limit: 7 days).",
  },
  {
    name: "asks a manager above INR 500",
    request: { daysSincePurchase: 2, hasBill: true, isOpened: false, amount: 750, paidBy: "upi" },
    decision: "ASK_MANAGER",
    reason: "Needs manager approval: amount 750 exceeds the 500 limit (INR).",
  },
  {
    name: "approves at the INR 500 boundary",
    request: { daysSincePurchase: 7, hasBill: true, isOpened: false, amount: 500, paidBy: "cash" },
    decision: "APPROVE",
    reason: "Approved: all SOP rules passed.",
  },
  {
    name: "approves a normal refund and pays back the same way",
    request: { daysSincePurchase: 3, hasBill: true, isOpened: false, amount: 200, paidBy: "upi" },
    decision: "APPROVE",
    reason: "Approved: all SOP rules passed.",
  },
];

for (const item of cases) {
  test(item.name, () => {
    const result = evaluateRefund(item.request);
    assert.equal(result.decision, item.decision);
    assert.equal(result.reason, item.reason);
    assert.equal(result.paybackMethod, item.request.paidBy);
  });
}

test("matches the authoritative Python implementation", () => {
  for (const item of cases) {
    const args = ["refund.py", "--days", String(item.request.daysSincePurchase), "--amount", String(item.request.amount)];
    if (item.request.hasBill) args.push("--has-bill");
    if (item.request.isOpened) args.push("--opened");
    args.push("--paid-by", item.request.paidBy);

    const run = spawnSync("python", args, { cwd: projectRoot, encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, new RegExp(`^Decision: ${item.decision}$`, "m"), item.name);
  }
});

test("validates bad input instead of approving", () => {
  assert.throws(
    () => validateRequest({ ...cases[0].request, daysSincePurchase: -1 }),
    /whole number/,
  );
  assert.throws(() => validateRequest({ ...cases[0].request, amount: 0 }), /positive number/);
  assert.throws(
    () => validateRequest({ ...cases[0].request, paidBy: "card" as never }),
    /paidBy must be one of cash, upi/,
  );
});
