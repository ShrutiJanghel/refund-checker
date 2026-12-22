/**
 * Refund rules from "Cafe refund SOP.pdf" (mirrors refund.py exactly).
 *
 * The AI never decides a refund: it only extracts facts. This module is the
 * single, deterministic source of decisions for the chatbot.
 */

export const REFUND_WINDOW_DAYS = 7;
export const MANAGER_APPROVAL_LIMIT = 500; // INR
export const PAYMENT_METHODS = ["cash", "upi"] as const;

export type PaymentMethod = (typeof PAYMENT_METHODS)[number];
export type Decision = "APPROVE" | "REJECT" | "ASK_MANAGER";

export interface RefundRequest {
  daysSincePurchase: number;
  hasBill: boolean;
  isOpened: boolean;
  amount: number; // INR
  paidBy: PaymentMethod;
}

export type RefundDraft = Partial<RefundRequest>;

export interface RefundResult {
  decision: Decision;
  reason: string;
  paybackMethod: PaymentMethod;
}

/** Validate a draft; throw on anything the SOP cannot accept. */
export function validateRequest(input: RefundDraft): RefundRequest {
  const days = input.daysSincePurchase;
  if (days === undefined || !Number.isInteger(days) || days < 0) {
    throw new Error("daysSincePurchase must be a whole number, zero or more");
  }

  if (typeof input.hasBill !== "boolean" || typeof input.isOpened !== "boolean") {
    throw new Error("hasBill and isOpened must be yes/no answers");
  }

  const amount = input.amount;
  if (amount === undefined || !Number.isFinite(amount) || amount <= 0) {
    throw new Error("amount must be a positive number");
  }

  const method = String(input.paidBy ?? "").trim().toLowerCase();
  if (!PAYMENT_METHODS.includes(method as PaymentMethod)) {
    throw new Error(`paidBy must be one of ${PAYMENT_METHODS.join(", ")}`);
  }

  return {
    daysSincePurchase: days,
    hasBill: input.hasBill,
    isOpened: input.isOpened,
    amount,
    paidBy: method as PaymentMethod,
  };
}

/** Apply the SOP in order; any rejection beats manager approval. */
export function evaluateRefund(request: RefundRequest): RefundResult {
  if (request.daysSincePurchase > REFUND_WINDOW_DAYS) {
    return {
      decision: "REJECT",
      reason: `Rejected: purchase was ${request.daysSincePurchase} days ago (limit: ${REFUND_WINDOW_DAYS} days).`,
      paybackMethod: request.paidBy,
    };
  }
  if (!request.hasBill) {
    return {
      decision: "REJECT",
      reason: "Rejected: no bill was shown.",
      paybackMethod: request.paidBy,
    };
  }
  if (request.isOpened) {
    return {
      decision: "REJECT",
      reason: "Rejected: the item has been opened.",
      paybackMethod: request.paidBy,
    };
  }
  if (request.amount > MANAGER_APPROVAL_LIMIT) {
    return {
      decision: "ASK_MANAGER",
      reason: `Needs manager approval: amount ${request.amount} exceeds the ${MANAGER_APPROVAL_LIMIT} limit (INR).`,
      paybackMethod: request.paidBy,
    };
  }
  return {
    decision: "APPROVE",
    reason: "Approved: all SOP rules passed.",
    paybackMethod: request.paidBy,
  };
}

/** Human-readable names of the facts still needed before a decision. */
export function missingFields(draft: RefundDraft): string[] {
  const missing: string[] = [];
  if (draft.daysSincePurchase === undefined) missing.push("days since purchase");
  if (draft.hasBill === undefined) missing.push("whether the bill was shown");
  if (draft.isOpened === undefined) missing.push("whether the item was opened");
  if (draft.amount === undefined) missing.push("refund amount (INR)");
  if (draft.paidBy === undefined) missing.push("payment method (cash or UPI)");
  return missing;
}

/** One-line summary of what the bot has collected so far. */
export function describeDraft(draft: RefundDraft): string {
  const show = (value: unknown): string => (value === undefined ? "?" : String(value));
  const yesNo = (value: boolean | undefined): string =>
    value === undefined ? "?" : value ? "yes" : "no";
  return [
    `days: ${show(draft.daysSincePurchase)}`,
    `bill: ${yesNo(draft.hasBill)}`,
    `opened: ${yesNo(draft.isOpened)}`,
    `amount: ${show(draft.amount)} INR`,
    `paid: ${show(draft.paidBy)}`,
  ].join("  |  ");
}
