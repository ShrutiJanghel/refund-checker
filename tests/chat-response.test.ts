import assert from "node:assert/strict";
import test from "node:test";
import { normalizeChatResponse } from "../src/gemini.js";

test("normalizes fact-mode response including remembered details", () => {
  const result = normalizeChatResponse({
    intent: "facts",
    answer: null,
    reply: "Got it.",
    daysSincePurchase: 2,
    hasBill: true,
    isOpened: false,
    amount: 750,
    paidBy: "upi",
    productName: "Chai latte",
    purchaseDate: "yesterday",
    notes: ["Customer: Rio"],
  });

  assert.equal(result.intent, "facts");
  assert.deepEqual(result.facts, {
    daysSincePurchase: 2,
    hasBill: true,
    isOpened: false,
    amount: 750,
    paidBy: "upi",
  });
  assert.deepEqual(result.memory, {
    productName: "Chai latte",
    purchaseDate: "yesterday",
    notes: ["Customer: Rio"],
  });
});

test("normalizes answer-mode response with ASCII-safe text", () => {
  const result = normalizeChatResponse({
    intent: "answer",
    answer: "₹750 for the chai latte, bought yesterday.",
    reply: "",
    daysSincePurchase: null,
    hasBill: null,
    isOpened: null,
    amount: null,
    paidBy: null,
    productName: null,
    purchaseDate: null,
    notes: [],
  });

  assert.equal(result.intent, "answer");
  assert.equal(result.answer, "INR750 for the chai latte, bought yesterday.");
  assert.deepEqual(result.facts, {});
});

test("invalid values never become accepted facts", () => {
  const result = normalizeChatResponse({
    intent: "facts",
    daysSincePurchase: -3,
    hasBill: "maybe",
    isOpened: "yes",
    amount: 0,
    paidBy: "card",
    productName: 42,
    notes: "not an array",
  });

  assert.deepEqual(result.facts, { isOpened: true });
  assert.deepEqual(result.memory, { productName: undefined, purchaseDate: undefined, notes: [] });
});
