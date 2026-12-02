# Demo Bank — conversational banking with A2UI widgets

A chat assistant for a fictional bank. Every widget in the conversation is rendered
from [A2UI](https://a2ui.org/) v1.0 messages using the official `@a2ui/react` renderer.
All data is mocked in memory and no real money moves. It runs offline with a
rule-based router, or with an LLM through a Bifrost gateway (see below).

## Demo

**A transfer, start to finish.** The assistant opens a fixed form, the review step
shows a picture chosen by a business rule, and money only moves on Confirm.

![Transfer flow: form, review with background picture, receipt](docs/demo/transfer.gif)

**A dashboard made of other components.** `MoneyOverview` holds the same
`AccountList`, `SpendingBreakdown` and `TransactionList` that also appear on
their own.

![Overview dashboard, then the account list on its own](docs/demo/overview.gif)

**Explain mode.** Outlines the building blocks inside a widget, shows blueprint
versus data, and switches the style of every widget at once.

![Explain mode: building blocks, reuse and the style switch](docs/demo/explain.gif)

**Live sequence.** Draws each request step by step, at service level and at
technical level, with the real payloads.

![Live sequence: services view, then technical view](docs/demo/live.gif)

## Run it

```powershell
npm install
```

```powershell
npm run dev
```

Open http://localhost:5173. Try: `Transfer $250 to Sarah`, `Show my balances`,
`Recent transactions`, `Where did my money go?`. Click **Show A2UI messages** to
watch the wire traffic.

## How consistency is guaranteed

The UI is component-based. `src/a2ui/catalog.tsx` is the whole component library
(`AccountList`, `TransactionList`, `SpendingBreakdown`, `TransferForm`,
`TransferReview`, `TransferReceipt`, `FlowNotice`). Each is a Zod schema plus a
React implementation that owns all markup and styling.

Nothing is generated on the fly:

- The catalog is an allowlist. A2UI's generic parts (`Card`, `Row`, `Text`…) are not
  in it, and the renderer runs with `STRICT_VALIDATION`, so a message that uses any
  other component fails with `Unknown component type` and is not drawn.
- The model has no way to send A2UI. It can only call a tool; the server maps each
  tool to a constant template in `server/templates.ts`.

So the agent never authors layout. It picks a **fixed template** and only changes
the **data model**:

```
"transfer 250 to Sarah"
  → createSurface  transfer-1
  → updateComponents  TRANSFER_TEMPLATES.form      (constant)
  → updateDataModel   { options, form, error }     (varies)

[Review transfer]  → action transfer.review
  → updateDataModel   /review
  → updateComponents  TRANSFER_TEMPLATES.review    (constant)

[Confirm transfer] → action transfer.confirm
  → updateDataModel   /receipt
  → updateComponents  TRANSFER_TEMPLATES.receipt   (constant)
```

The surface updates in place, so form → review → receipt is one widget with the
same shell and stepper each time.

## Layout

- `server/bank.ts` — mock accounts, payees, transactions.
- `server/templates.ts` — the fixed A2UI templates.
- `server/agent.ts` — intent routing and the transfer state machine. The pending
  transfer is stored server-side at review; confirm executes that stored copy, not
  values sent back by the client.
- `server/llm.ts` — LLM tool-calling through the Bifrost gateway.
- `server/index.ts` — `POST /api/chat`, `POST /api/action`, `GET /api/config`.
- `src/a2ui/catalog.tsx` — the banking component catalog.
- `src/App.tsx` — chat shell, `MessageProcessor`, `A2uiSurface`, wire log.

## LLM (Bifrost gateway)

Set these in `.env` (not committed), then restart `npm run dev`:

```
LLM_BASE_URL=http://localhost:8080     # Bifrost address; a trailing /v1 is fine
LLM_API_KEY=...                        # sent as Authorization: Bearer
LLM_MODEL=vllm/deepseek-v41-flash-1m
```

`server/llm.ts` calls `POST {LLM_BASE_URL}/v1/chat/completions` with four tools:
`show_accounts`, `show_transactions`, `show_spending`, `start_transfer`. Each tool
maps to a fixed A2UI template, so the model chooses which component to show and
with what data, but cannot change a static flow's UI. There is no tool that moves
money: a transfer only runs when the user presses Confirm in the widget, which is
handled without the model. The self-hosted model must have tool calling enabled
(for vLLM: `--enable-auto-tool-choice` plus a matching `--tool-call-parser`).

With no key, or if the gateway call fails, the server falls back to the rule-based
router in `server/agent.ts`. The composer shows which one is active.

## Note

`.npmrc` pins `os=win32` for this project because the user-level npm config on this
machine sets `os=linux`, which makes npm skip the Windows native binaries Vite and
TypeScript need. Remove it if you move the project to another OS.
