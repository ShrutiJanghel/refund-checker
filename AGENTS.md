# AGENTS.md

## Project

A tiny, dependency-free Python refund checker for **Chai Corner Café**.
The authoritative rules live in `Cafe refund SOP.pdf` in this folder.

## Layout

- `refund.py` — the whole implementation: request model, rule evaluation, interactive questionnaire, and CLI entry point.
- `Cafe refund SOP.pdf` — source of truth for the rules; treat as read-only.

## Refund rules (from the SOP)

| # | Rule | If it fails |
| - | ---- | ----------- |
| 1 | Refund only within 7 days of purchase | Reject |
| 2 | Customer must show the bill | Reject |
| 3 | Opened food or drink gets no refund | Reject |
| 4 | Refund above ₹500 needs manager approval | Ask manager |

## Decision order

1. If any of rules 1–3 fails → `REJECT` (a rejection always wins).
2. Otherwise, if amount is above ₹500 → `ASK_MANAGER`.
3. Otherwise → `APPROVE`.
4. Refunds are paid back the same way the customer paid (`cash` or `upi`).

## Conventions

- Python 3.10+, standard library only. Keep this a single-file project unless asked otherwise.
- Keep SOP thresholds in named constants at the top of `refund.py`.
- Use type hints and short docstrings. `evaluate_refund()` stays pure (no I/O); printing happens only in CLI helpers (`print_result`, `main()`).
- No side effects on import. Running with no arguments starts the 4-question questionnaire; passing arguments uses the flags below.
- Amounts are Indian rupees (INR); `days_since_purchase` is whole days.
- Keep CLI output ASCII-safe (Windows terminals may not print `₹`); use `INR` in messages.

## How to run

Interactive questionnaire (no arguments):

```bash
python refund.py
```

It asks exactly four questions, re-prompting politely on invalid answers:

1. Days since purchase (whole number, zero or more)
2. Did the customer show the bill? (`yes`/`no`)
3. Has the item been opened? (`yes`/`no`)
4. Refund amount and original payment method in one answer, e.g. `750 upi`

Example transcript: `2`, `yes`, `no`, `750 upi` → `ASK_MANAGER`, pay back via `upi`.

Flag mode is still available for scripts and tests:

```bash
python refund.py --days 2 --has-bill --amount 750 --paid-by upi   # ASK_MANAGER
python refund.py --days 9 --has-bill --amount 100 --paid-by cash  # REJECT
python refund.py --days 3 --has-bill --opened --amount 200        # REJECT
python refund.py --days 3 --has-bill --amount 200 --paid-by cash  # APPROVE
```

Flags: `--days` (required), `--amount` (required), `--has-bill`, `--opened`, `--paid-by {cash,upi}`.

## When changing behaviour

- Treat the PDF as the source of truth. If it changes, update the constants, the rules, and this file together.
- Preserve the decision order above. Put any new rejection checks inside `evaluate_refund()` before the manager check.
- Validate bad input with `ValueError` in `RefundRequest`; never silently approve.
- No network calls, databases, config files, or third-party packages.
