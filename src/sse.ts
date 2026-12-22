/**
 * Minimal Server-Sent Events endpoint built on node:http (no dependencies).
 *
 * The terminal Ink app stays the interface; this stream simply mirrors what
 * happens in the conversation so other local tools can observe it.
 */

import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { refundEvents, type RefundEvent, type RefundEventBus } from "./events.js";

export function formatSseEvent(event: RefundEvent): string {
  return `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
}

export interface SseOptions {
  port?: number;
  host?: string;
  bus?: RefundEventBus;
  keepAliveMs?: number;
}

export interface RunningSseServer {
  port: number;
  close: () => Promise<void>;
}

export async function startSseServer(options: SseOptions = {}): Promise<RunningSseServer> {
  const bus = options.bus ?? refundEvents;
  const clients = new Set<ServerResponse>();

  const server = createServer((request, response) => {
    const path = new URL(request.url ?? "/", "http://localhost").pathname;

    if (path === "/health") {
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ ok: true }));
      return;
    }

    if (path === "/events" || path === "/sse") {
      response.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      });
      response.write("retry: 3000\n\n");
      for (const event of bus.snapshot()) response.write(formatSseEvent(event));

      const onEvent = (event: RefundEvent): void => {
        if (!response.writableEnded) response.write(formatSseEvent(event));
      };
      bus.on("event", onEvent);
      clients.add(response);

      const keepAlive = setInterval(() => {
        if (!response.writableEnded) response.write(": ping\n\n");
      }, options.keepAliveMs ?? 15000);

      const cleanup = (): void => {
        clearInterval(keepAlive);
        bus.off("event", onEvent);
        clients.delete(response);
      };
      request.on("close", cleanup);
      response.on("close", cleanup);
      return;
    }

    response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    response.end("Not found. SSE endpoint: /events\n");
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port ?? 8787, options.host ?? "127.0.0.1", resolve);
  });

  const port = (server.address() as AddressInfo).port;
  return {
    port,
    close: async () => {
      for (const client of clients) client.end();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
