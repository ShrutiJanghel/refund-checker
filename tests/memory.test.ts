import assert from "node:assert/strict";
import test from "node:test";
import { buildFollowUp, describeMemory, emptyMemory, mergeMemory } from "../src/memory.js";

test("remembers product name, purchase date and new notes", () => {
  const memory = mergeMemory(emptyMemory(), {
    productName: "Chai latte",
    purchaseDate: "yesterday",
    notes: ["Customer: Rio", "customer: rio", ""],
  });
  assert.equal(memory.productName, "Chai latte");
  assert.equal(memory.purchaseDate, "yesterday");
  assert.deepEqual(memory.notes, ["Customer: Rio"]);
});

test("keeps previously known details when no new value is given", () => {
  const existing = { productName: "Filter coffee", purchaseDate: "12 Dec 2026", notes: ["Gift receipt"] };
  const updated = mergeMemory(existing, { productName: null, purchaseDate: null, notes: [] });
  assert.deepEqual(updated, existing);
});

test("describes remembered details", () => {
  const memory = mergeMemory(emptyMemory(), {
    productName: "Chai latte",
    purchaseDate: "yesterday",
    notes: ["Customer: Rio"],
  });
  assert.equal(describeMemory(memory), "product: Chai latte  |  purchased: yesterday  |  notes: Customer: Rio");
  assert.equal(describeMemory(emptyMemory()), "none yet");
});

test("follow-ups ask only for missing facts", () => {
  assert.equal(
    buildFollowUp(["refund amount (INR)", "payment method (cash or UPI)"], "Thanks!"),
    "Thanks! I still need: refund amount (INR), payment method (cash or UPI).",
  );
});

test("an AI acknowledgement that asks its own question is discarded", () => {
  assert.equal(
    buildFollowUp(["refund amount (INR)"], "Thanks! What was the amount?"),
    "I still need: refund amount (INR).",
  );
  assert.equal(buildFollowUp([], "Please tell me more"), "");
});
