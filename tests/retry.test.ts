import assert from "node:assert/strict";
import test from "node:test";
import { errorStatus, friendlyApiError, isRetryableError, withRetry } from "../src/retry.js";

test("reads error status from common SDK shapes", () => {
  assert.equal(errorStatus({ status: 503 }), 503);
  assert.equal(errorStatus({ code: 429 }), 429);
  assert.equal(errorStatus({ response: { status: "500" } }), 500);
  assert.equal(errorStatus(new Error("network down")), undefined);
});

test("classifies transient errors as retryable", () => {
  for (const error of [
    { status: 429, message: "rate limit" },
    { status: 503, message: "unavailable" },
    new Error("RESOURCE_EXHAUSTED"),
    new Error("temporarily UNAVAILABLE"),
  ]) {
    assert.equal(isRetryableError(error), true, String(error));
  }
  assert.equal(isRetryableError({ status: 400, message: "bad request" }), false);
  assert.equal(isRetryableError(new Error("bad key")), false);
});

test("retries transient failures then succeeds", async () => {
  let calls = 0;
  const attempts: number[] = [];
  const waits: number[] = [];
  const value = await withRetry(
    async () => {
      calls++;
      if (calls < 3) throw { status: 503 };
      return "ok";
    },
    {
      attempts: 3,
      baseDelayMs: 1000,
      onRetry: (attempt) => attempts.push(attempt),
      wait: async (ms) => {
        waits.push(ms);
      },
    },
  );
  assert.equal(value, "ok");
  assert.equal(calls, 3);
  assert.deepEqual(attempts, [1, 2]);
  assert.deepEqual(waits, [1000, 2000]);
});

test("does not retry a permanent failure", async () => {
  let calls = 0;
  await assert.rejects(
    withRetry(
      async () => {
        calls++;
        throw { status: 400 };
      },
      { wait: async () => {} },
    ),
  );
  assert.equal(calls, 1);
});

test("friendly error keeps the conversation reusable", () => {
  const message = friendlyApiError({ status: 503 });
  assert.match(message, /HTTP 503/);
  assert.match(message, /kept everything you shared/);
  assert.match(message, /retry/);
});
