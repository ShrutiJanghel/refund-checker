/** Typed event bus shared by the Ink interface and the optional SSE stream. */

import { EventEmitter } from "node:events";
import type { Memory } from "./memory.js";
import type { Decision, PaymentMethod, RefundDraft } from "./sop.js";

export type RefundEvent =
  | { type: "status"; phase: "thinking" | "retrying" | "idle"; attempt?: number; total?: number }
  | { type: "message"; role: "user" | "assistant" | "error" | "decision"; text: string }
  | { type: "facts"; draft: RefundDraft }
  | { type: "memory"; memory: Memory }
  | { type: "decision"; decision: Decision; reason: string; paybackMethod: PaymentMethod };

const MAX_HISTORY = 100;

export class RefundEventBus extends EventEmitter {
  private readonly history: RefundEvent[] = [];

  publish(event: RefundEvent): void {
    this.history.push(event);
    if (this.history.length > MAX_HISTORY) this.history.shift();
    this.emit("event", event);
  }

  snapshot(): RefundEvent[] {
    return [...this.history];
  }
}

export const refundEvents = new RefundEventBus();
