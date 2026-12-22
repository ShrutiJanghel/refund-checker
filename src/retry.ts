/** Retry policy for transient Gemini failures (429/503 and similar). */

const RETRYABLE_STATUS = new Set([408, 429, 500, 502, 503, 504]);

export function errorStatus(error: unknown): number | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  const value = error as Record<string, unknown>;
  const response = value.response as Record<string, unknown> | undefined;
  const raw = value.status ?? value.code ?? response?.status;
  const status = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw) : NaN;
  return Number.isFinite(status) && status > 0 ? status : undefined;
}

export function isRetryableError(error: unknown): boolean {
  const status = errorStatus(error);
  if (status !== undefined && RETRYABLE_STATUS.has(status)) return true;
  const value = error as { message?: unknown; name?: unknown } | null;
  const text = `${String(value?.message ?? "")} ${String(value?.name ?? "")}`.toUpperCase();
  return /RESOURCE_EXHAUSTED|UNAVAILABLE|RATE_LIMIT|DEADLINE_EXCEEDED|\b429\b|\b503\b/.test(text);
}

export interface RetryOptions {
  attempts?: number;
  baseDelayMs?: number;
  onRetry?: (attempt: number, total: number) => void;
  wait?: (ms: number) => Promise<void>;
}

/** Retry only transient failures; preserve the original error otherwise. */
export async function withRetry<T>(task: () => Promise<T>, options: RetryOptions = {}): Promise<T> {
  const attempts = options.attempts ?? 3;
  const baseDelayMs = options.baseDelayMs ?? 1000;
  const wait = options.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  let lastError: unknown;

  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return await task();
    } catch (error) {
      lastError = error;
      if (attempt >= attempts || !isRetryableError(error)) throw error;
      options.onRetry?.(attempt, attempts);
      await wait(baseDelayMs * 2 ** (attempt - 1));
    }
  }
  throw lastError;
}

export function friendlyApiError(error: unknown): string {
  const status = errorStatus(error);
  const suffix = status ? ` (HTTP ${status})` : "";
  const hint = isRetryableError(error)
    ? "Gemini is busy right now. I kept everything you shared - type 'retry' to try again, or repeat your last message."
    : "I couldn't reach Gemini. I kept everything you shared - check GEMINI_API_KEY in .env, then type 'retry'.";
  return `Sorry, the AI service failed${suffix}. ${hint}`;
}
