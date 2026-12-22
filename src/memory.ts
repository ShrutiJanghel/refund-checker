/** Durable, non-SOP details the customer shares during a conversation. */

export interface Memory {
  productName?: string;
  purchaseDate?: string;
  notes: string[];
}

export interface MemoryUpdate {
  productName?: string | null;
  purchaseDate?: string | null;
  notes: string[];
}

export function emptyMemory(): Memory {
  return { notes: [] };
}

function clean(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed || undefined;
}

/** Keep what is already known and add only genuinely new details. */
export function mergeMemory(current: Memory, update: MemoryUpdate | undefined): Memory {
  if (!update) return current;

  const productName = clean(update.productName) ?? current.productName;
  const purchaseDate = clean(update.purchaseDate) ?? current.purchaseDate;
  const notes = [...current.notes];
  for (const raw of update.notes ?? []) {
    const note = clean(raw);
    if (note && !notes.some((old) => old.toLowerCase() === note.toLowerCase())) {
      notes.push(note);
    }
  }
  return { productName, purchaseDate, notes: notes.slice(-12) };
}

export function describeMemory(memory: Memory): string {
  const parts: string[] = [];
  if (memory.productName) parts.push(`product: ${memory.productName}`);
  if (memory.purchaseDate) parts.push(`purchased: ${memory.purchaseDate}`);
  if (memory.notes.length) parts.push(`notes: ${memory.notes.join("; ")}`);
  return parts.length ? parts.join("  |  ") : "none yet";
}

/** Only accept a short acknowledgement that does not itself ask a question. */
export function safeAck(reply: string): string {
  const text = reply.trim().replace(/\s+/g, " ");
  if (!text || text.length > 120 || text.includes("?")) return "";
  if (/\b(need|still|please|tell|give|provide|what|which|ask)\b/i.test(text)) return "";
  return text;
}

/** Follow-ups are built locally so they can only request truly missing facts. */
export function buildFollowUp(missing: string[], reply: string): string {
  const parts = [safeAck(reply)];
  if (missing.length) parts.push(`I still need: ${missing.join(", ")}.`);
  return parts.filter(Boolean).join(" ");
}
