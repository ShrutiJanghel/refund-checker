import { render } from "ink";
import React from "react";
import App from "./app.js";
import { startSseServer, type RunningSseServer } from "./sse.js";

if (!process.stdin.isTTY) {
  console.error("This chatbot needs an interactive terminal. Run 'npm start' in a terminal window.");
  process.exit(1);
}

let sse: RunningSseServer | undefined;
if (process.env.SSE_ENABLED !== "false") {
  const configured = Number(process.env.SSE_PORT ?? "8787");
  const port = Number.isInteger(configured) && configured > 0 ? configured : 8787;
  try {
    sse = await startSseServer({ port });
    process.stderr.write(`SSE stream: http://127.0.0.1:${sse.port}/events\n`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`SSE server not started (${message}); terminal chatbot continues.\n`);
  }
}

const app = render(<App />);
await app.waitUntilExit();
if (sse) await sse.close();
