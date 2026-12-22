import assert from "node:assert/strict";
import test from "node:test";
import type { ReadableStreamDefaultReader } from "node:stream/web";
import { RefundEventBus, type RefundEvent } from "../src/events.js";
import { formatSseEvent, startSseServer } from "../src/sse.js";

type Reader = ReadableStreamDefaultReader<Uint8Array>;

async function readWithTimeout(reader: Reader): Promise<Awaited<ReturnType<Reader["read"]>>> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      reader.read(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("SSE read timed out")), 3000);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

test("formats events in SSE wire format", () => {
  const event: RefundEvent = { type: "status", phase: "idle" };
  assert.equal(formatSseEvent(event), 'event: status\ndata: {"type":"status","phase":"idle"}\n\n');
});

test("replays a bounded event history to late subscribers", () => {
  const bus = new RefundEventBus();
  for (let index = 0; index < 105; index++) {
    bus.publish({ type: "message", role: "assistant", text: String(index) });
  }
  const snapshot = bus.snapshot();
  assert.equal(snapshot.length, 100);
  assert.match(JSON.stringify(snapshot[0]), /"text":"5"/);
});

test("serves health and streams published events", async () => {
  const bus = new RefundEventBus();
  const sse = await startSseServer({ port: 0, bus, keepAliveMs: 60000 });
  const controller = new AbortController();

  try {
    const health = await fetch(`http://127.0.0.1:${sse.port}/health`);
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), { ok: true });

    const missing = await fetch(`http://127.0.0.1:${sse.port}/unknown`);
    assert.equal(missing.status, 404);

    const stream = await fetch(`http://127.0.0.1:${sse.port}/events`, { signal: controller.signal });
    assert.equal(stream.status, 200);
    assert.match(stream.headers.get("content-type") ?? "", /text\/event-stream/);
    assert.ok(stream.body);

    const reader = stream.body.getReader();
    const decoder = new TextDecoder();
    let text = "";
    bus.publish({ type: "facts", draft: { daysSincePurchase: 2 } });

    for (let attempt = 0; attempt < 10 && !text.includes("event: facts"); attempt++) {
      const { value, done } = await readWithTimeout(reader);
      if (done) break;
      text += decoder.decode(value, { stream: true });
    }
    assert.match(text, /event: facts/);
    assert.match(text, /"daysSincePurchase":2/);
  } finally {
    controller.abort();
    await sse.close();
  }
});
