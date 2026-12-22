# Chai Corner Cafe - Refund Chatbot

A terminal chatbot built with React Ink. It understands plain English with Gemini
(free `gemini-3.5-flash-lite`, temperature `0.1`) but **never lets the AI decide a
refund**: the SOP decision is computed locally by `src/sop.ts`, which mirrors
`refund.py` and `Cafe refund SOP.pdf` exactly.

## Setup

`GEMINI_API_KEY` must be in the `.env` file in this folder. Then install once:

```bash
npm install
```

## Run

```bash
npm start
```

Example: `a chai latte bought yesterday, bill shown, still sealed, refund 750 upi`.
The bot remembers the product and purchase date, asks only for facts still
missing, and waits for `confirm` before applying the SOP. You can ask questions
at any time, e.g. `what did I buy?` or `what do you still need?` - answers are
grounded in the details already collected.

Type `quit` (or press Ctrl+C) to exit. If Gemini returns 503/429, the bot retries
with backoff; if it still fails, nothing you shared is lost - type `retry` to
try the same message again.

Optional: set `GEMINI_MODEL` in `.env` to use a different Gemini model.

## SSE (no browser frontend, no new dependencies)

`npm start` also starts a small `node:http` server that mirrors terminal-chat
events. The terminal stays the interface; SSE is only an output stream.

- Stream: `http://127.0.0.1:8787/events` (alias `/sse`)
- Health: `http://127.0.0.1:8787/health`
- Events: `status`, `message`, `facts`, `memory`, `decision` (last 100 replayed
  to new subscribers)
- Set `SSE_PORT=9000` in `.env` to change the port, or `SSE_ENABLED=false` to
  disable the server. A port conflict only prints a warning; the chatbot keeps
  working.

The SOP decisions still come from `src/sop.ts`; the stream never sends data to
Gemini and never exposes `GEMINI_API_KEY`.

## Tests

```bash
npm test
```

Tests cover the SOP rules (cross-checked against `refund.py`), conversation
memory, missing-fact follow-ups, response validation, and 503/429 retry logic.

## SOP (source of truth: `Cafe refund SOP.pdf`)

1. Refund only within 7 days of purchase.
2. The customer must show the bill.
3. Opened food or drink gets no refund.
4. Above INR 500 needs manager approval.

Rejections always win; otherwise above INR 500 asks a manager; otherwise approve.
Refunds are paid back the same way (cash or UPI).
