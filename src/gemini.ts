/**
 * Gemini integration: conversation -> structured facts and grounded answers.
 *
 * The model is deliberately kept out of the decision path. It runs at a low
 * temperature on the free flash-lite tier, remembers non-SOP details, and only
 * fills in facts; the SOP decision is always made locally by evaluateRefund().
 */

import { GoogleGenAI } from "@google/genai";
import { config as loadEnv } from "dotenv";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Memory, MemoryUpdate } from "./memory.js";
import { withRetry } from "./retry.js";
import type { PaymentMethod, RefundDraft } from "./sop.js";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
loadEnv({ path: resolve(projectRoot, ".env"), quiet: true });

/** Free-tier flash-lite model; override with GEMINI_MODEL in .env if needed. */
export const GEMINI_MODEL = process.env.GEMINI_MODEL?.trim() || "gemini-3.5-flash-lite";
/** Low temperature keeps extraction factual and repeatable. */
export const GEMINI_TEMPERATURE = 0.1;
const MAX_ATTEMPTS = 3;
const BASE_DELAY_MS = 1000;

export interface ChatTurn {
  role: "user" | "assistant";
  text: string;
}

export type Intent = "answer" | "facts";

export interface ChatResponse {
  intent: Intent;
  /** Grounded in known facts/memory; used only when intent is "answer". */
  answer: string;
  /** Short acknowledgement; used only in facts mode. */
  reply: string;
  facts: RefundDraft;
  memory: MemoryUpdate;
}

export interface TurnOptions {
  history: ChatTurn[];
  latest: string;
  knownFacts: RefundDraft;
  knownMemory: Memory;
  missing: string[];
  onRetry?: (attempt: number, total: number) => void;
}

const SYSTEM_INSTRUCTION = `You are the front-desk chat assistant for Chai Corner Cafe.

The cafe SOP (for answering questions about the rules only):
1. A refund is allowed only within 7 days of purchase.
2. The customer must show the bill.
3. Food or drink that has been opened gets no refund.
4. Refunds above INR 500 need manager approval.
If any of rules 1-3 fails the request is rejected; otherwise above INR 500 goes to a manager; otherwise it is approved. Refunds are paid back the same way the customer paid (cash or UPI).

CRITICAL: You never decide or state the outcome of the current refund request. A separate deterministic program does that. You may describe the general SOP rules when asked, but never announce an approval, rejection, or manager request for this request.

You receive knownFacts (SOP facts collected so far), knownMemory (productName, purchaseDate, notes the customer shared), and missingFacts. Use all of them.

Two intents:
- "answer": the user asks a question, e.g. "what did I say I bought?", "how much was it?", "what do you still need?", "what's the SOP?". Set answer to 1-2 short sentences grounded ONLY in knownFacts, knownMemory, missingFacts and the SOP above. If something is not known, say "I don't have that yet." Never invent details. Set reply to "".
- "facts": the user provides or corrects details. Set answer to null. Fill every fact field you can (keep known values unless clearly corrected; use null when not stated). Also extract memory: productName (item/product mentioned), purchaseDate (verbatim phrase such as "yesterday" or "12 Dec 2026"), and notes (short NEW durable details not already in knownMemory; empty array if none). Set reply to one short friendly acknowledgement that asks no questions and mentions no rules.

Critical anti-guessing rules:
- hasBill may be true ONLY if the user explicitly says a bill or receipt was shown, and false ONLY if they explicitly say there was no bill. Otherwise null.
- isOpened may be true ONLY if the user explicitly says the item was opened, and false ONLY if they explicitly say it was unopened or sealed. Otherwise null.
- Never infer either boolean from silence, from words like "bought", "purchase", "refund", or from what customers usually do. A missing fact is null, never a guess.

Interpretation: "today" = 0 days, "yesterday" = 1 day. Amounts are in INR. Use "INR", never the rupee symbol. Plain ASCII only. Never guess a missing fact.

Return ONLY JSON with exactly these keys:
intent, answer, reply, daysSincePurchase, hasBill, isOpened, amount, paidBy, productName, purchaseDate, notes.`;

const RESPONSE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "intent",
    "answer",
    "reply",
    "daysSincePurchase",
    "hasBill",
    "isOpened",
    "amount",
    "paidBy",
    "productName",
    "purchaseDate",
    "notes",
  ],
  properties: {
    intent: { type: "string", enum: ["answer", "facts"] },
    answer: { anyOf: [{ type: "string" }, { type: "null" }] },
    reply: { type: "string" },
    daysSincePurchase: {
      anyOf: [{ type: "integer", minimum: 0 }, { type: "null" }],
      description: "Whole days since purchase; today is 0.",
    },
    hasBill: { anyOf: [{ type: "boolean" }, { type: "null" }] },
    isOpened: { anyOf: [{ type: "boolean" }, { type: "null" }] },
    amount: { anyOf: [{ type: "number", exclusiveMinimum: 0 }, { type: "null" }] },
    paidBy: { anyOf: [{ type: "string", enum: ["cash", "upi"] }, { type: "null" }] },
    productName: { anyOf: [{ type: "string" }, { type: "null" }] },
    purchaseDate: { anyOf: [{ type: "string" }, { type: "null" }] },
    notes: { type: "array", items: { type: "string" }, maxItems: 5 },
  },
};

function getClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is missing. Add it to the .env file in the project folder.");
  }
  return new GoogleGenAI({ apiKey });
}

function asAscii(value: unknown, limit: number): string {
  return String(value ?? "")
    .replace(/₹/g, "INR")
    .replace(/[^\x20-\x7e]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, limit);
}

function optionalAscii(value: unknown, limit: number): string | undefined {
  if (typeof value !== "string") return undefined;
  return asAscii(value, limit) || undefined;
}

function yesNo(value: unknown): boolean | undefined {
  if (typeof value === "boolean") return value;
  if (typeof value === "string") {
    if (/^(yes|y|true)$/i.test(value.trim())) return true;
    if (/^(no|n|false)$/i.test(value.trim())) return false;
  }
  return undefined;
}

/** Validate a Gemini response before any of it reaches the app state. */
export function normalizeChatResponse(raw: Record<string, unknown>): ChatResponse {
  const days = raw.daysSincePurchase;
  const amount = raw.amount;
  const notes = Array.isArray(raw.notes)
    ? raw.notes.slice(0, 5).map((note) => asAscii(note, 120)).filter(Boolean)
    : [];

  const facts: RefundDraft = {};
  if (typeof days === "number" && Number.isInteger(days) && days >= 0) {
    facts.daysSincePurchase = days;
  }
  const hasBill = yesNo(raw.hasBill);
  if (hasBill !== undefined) facts.hasBill = hasBill;
  const isOpened = yesNo(raw.isOpened);
  if (isOpened !== undefined) facts.isOpened = isOpened;
  if (typeof amount === "number" && Number.isFinite(amount) && amount > 0) {
    facts.amount = amount;
  }
  if (raw.paidBy === "cash" || raw.paidBy === "upi") {
    facts.paidBy = raw.paidBy as PaymentMethod;
  }

  return {
    intent: raw.intent === "answer" ? "answer" : "facts",
    answer: asAscii(raw.answer, 400),
    reply: asAscii(raw.reply, 180),
    facts,
    memory: {
      productName: optionalAscii(raw.productName, 120),
      purchaseDate: optionalAscii(raw.purchaseDate, 120),
      notes,
    },
  };
}

function parseJsonObject(text: string): Record<string, unknown> {
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end <= start) {
    throw new Error("Gemini did not return a JSON object.");
  }
  const parsed: unknown = JSON.parse(cleaned.slice(start, end + 1));
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("Gemini returned an unexpected JSON value.");
  }
  return parsed as Record<string, unknown>;
}

/** One Gemini turn, retried on transient 429/503-style failures. */
export async function chatTurn(options: TurnOptions): Promise<ChatResponse> {
  const ai = getClient();
  const transcript = [...options.history, { role: "user" as const, text: options.latest }]
    .slice(-20)
    .map((turn) => `${turn.role === "user" ? "User" : "Assistant"}: ${turn.text}`)
    .join("\n");

  const requestText = [
    `knownFacts: ${JSON.stringify(options.knownFacts)}`,
    `knownMemory: ${JSON.stringify(options.knownMemory)}`,
    `missingFacts: ${JSON.stringify(options.missing)}`,
    "",
    "Conversation:",
    transcript,
  ].join("\n");

  const response = await withRetry(
    () =>
      ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: [{ role: "user", parts: [{ text: requestText }] }],
        config: {
          systemInstruction: SYSTEM_INSTRUCTION,
          temperature: GEMINI_TEMPERATURE,
          maxOutputTokens: 600,
          responseMimeType: "application/json",
          responseJsonSchema: RESPONSE_SCHEMA,
        },
      }),
    { attempts: MAX_ATTEMPTS, baseDelayMs: BASE_DELAY_MS, onRetry: options.onRetry },
  );

  return normalizeChatResponse(parseJsonObject(response.text ?? ""));
}

/** Merge newly extracted facts over the ones already collected. */
export function mergeFacts(draft: RefundDraft, facts: RefundDraft): RefundDraft {
  const next: RefundDraft = { ...draft };
  for (const [key, value] of Object.entries(facts)) {
    if (value !== undefined) {
      Object.assign(next, { [key]: value });
    }
  }
  return next;
}
