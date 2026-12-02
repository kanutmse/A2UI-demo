// LLM-backed intent handling via the Bifrost gateway (OpenAI-compatible
// POST {LLM_BASE_URL}/v1/chat/completions with tool calling).
//
// The model's only powers are: reply in text, and call one of the tools below.
// Each tool maps to a widget builder in agent.ts, which emits a FIXED A2UI
// template. The model picks the component and its data — never the layout —
// and it has no tool that moves money: a transfer only executes when the user
// presses Confirm in the widget (handled deterministically in handleAction).

import {bank} from './bank.ts';
import {
  DEFAULT_SUGGESTIONS,
  showAccounts,
  showOverview,
  showSpending,
  showTransactions,
  startTransfer,
  type AgentReply,
  type Session,
} from './agent.ts';
import {componentOf, describeA2ui, noTrace, type Emit} from './trace.ts';

export const llmConfig = () => ({
  baseUrl: (process.env.LLM_BASE_URL ?? '').trim().replace(/\/+$/, '').replace(/\/v1$/, ''),
  apiKey: (process.env.LLM_API_KEY ?? '').trim(),
  model: (process.env.LLM_MODEL ?? 'vllm/deepseek-v41-flash-1m').trim(),
});

export const llmEnabled = () => {
  const c = llmConfig();
  return Boolean(c.baseUrl && c.apiKey);
};

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
}
interface ToolCall {
  id: string;
  type: 'function';
  function: {name: string; arguments: string};
}

const MAX_TOOL_ROUNDS = 3;
const MAX_HISTORY = 24;

function systemPrompt(): string {
  const accounts = bank.accounts().map(a => `- ${a.id}: ${a.name} (${a.type}, •••• ${a.mask})`);
  const payees = bank.payees().map(p => `- ${p.id}: ${p.name}`);
  return [
    'You are the assistant inside the Demo Bank app, talking to the customer Alex.',
    'You help with: a full money overview, account balances, recent transactions, a spending breakdown, and starting a money transfer.',
    '',
    'Rules:',
    '- To show information or start a transfer, call a tool. Each tool displays a widget to the user.',
    '- After a tool call, reply with ONE short sentence. Do not repeat figures the widget already shows.',
    '- You cannot move money. start_transfer only opens a form; the user must review and confirm in the widget.',
    '  Never say a transfer was sent unless the conversation contains a note that it completed.',
    '- Only pass ids listed below. If the user names someone who is not listed, leave that field out.',
    '- Never invent balances, transactions or account details. Use tool results only.',
    '- For anything outside banking, briefly say what you can help with. Plain text only, no markdown.',
    '',
    'Customer accounts:',
    ...accounts,
    'Saved payees:',
    ...payees,
  ].join('\n');
}

function tools() {
  const fundingIds = bank.fundingAccounts().map(a => a.id);
  const recipientIds = bank.recipients().map(r => r.id);
  const accountIds = bank.accounts().map(a => a.id);
  const fn = (name: string, description: string, properties: Record<string, unknown> = {}) => ({
    type: 'function',
    function: {name, description, parameters: {type: 'object', properties, additionalProperties: false}},
  });
  return [
    fn(
      'show_overview',
      'Show a dashboard widget with the full picture: net position, key totals, accounts, spending and latest activity. Use for broad questions such as how am I doing, overview, summary or everything.',
    ),
    fn('show_accounts', 'Show a widget listing all accounts with their balances. Use when the user asks only about balances or accounts.'),
    fn('show_transactions', 'Show a widget with recent transactions, for one account or all accounts.', {
      account_id: {type: 'string', enum: accountIds, description: 'Omit to include all accounts.'},
    }),
    fn('show_spending', 'Show a widget with a breakdown of spending by category.'),
    fn('start_transfer', 'Open the transfer form widget, optionally prefilled. Does not move money.', {
      from_account_id: {type: 'string', enum: fundingIds},
      to_recipient_id: {type: 'string', enum: recipientIds},
      amount: {type: 'number', description: 'Amount in USD, if the user stated one.'},
    }),
  ];
}

/** Runs a tool: returns the widget reply plus a factual result for the model to read. */
function runTool(session: Session, name: string, args: Record<string, unknown>): {reply: AgentReply; result: unknown} {
  const pick = (value: unknown, allowed: string[]) =>
    typeof value === 'string' && allowed.includes(value) ? value : undefined;

  switch (name) {
    case 'show_overview':
      return {
        reply: showOverview(session),
        result: {displayed: 'overview dashboard widget', summary: bank.summary(), accounts: bank.accounts(), spending: bank.spendingByCategory()},
      };
    case 'show_accounts':
      return {reply: showAccounts(session), result: {displayed: 'accounts widget', accounts: bank.accounts()}};
    case 'show_transactions': {
      const accountId = pick(args.account_id, bank.accounts().map(a => a.id));
      return {
        reply: showTransactions(session, accountId),
        result: {displayed: 'transactions widget', transactions: bank.transactions(accountId)},
      };
    }
    case 'show_spending':
      return {reply: showSpending(session), result: {displayed: 'spending widget', categories: bank.spendingByCategory()}};
    case 'start_transfer': {
      const amount = Number(args.amount);
      return {
        reply: startTransfer(session, {
          fromId: pick(args.from_account_id, bank.fundingAccounts().map(a => a.id)),
          toId: pick(args.to_recipient_id, bank.recipients().map(r => r.id)),
          amount: Number.isFinite(amount) && amount > 0 ? String(amount) : undefined,
        }),
        result: {displayed: 'transfer form widget', status: 'Waiting for the user to review and confirm. No money has moved.'},
      };
    }
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

async function chatCompletion(messages: ChatMessage[], emit: Emit, call: number): Promise<ChatMessage> {
  const {baseUrl, apiKey, model} = llmConfig();
  const body = {model, messages, tools: tools(), tool_choice: 'auto', temperature: 0.2, max_tokens: 600};
  const last = messages.at(-1);
  emit({
    from: 'server',
    to: 'llm',
    kind: 'llm_request',
    title: `LLM call ${call}: POST /v1/chat/completions`,
    summary:
      last?.role === 'tool'
        ? `Sends the tool result back so the model can write its caption · ${messages.length} messages`
        : `System prompt + conversation (${messages.length} messages) + ${body.tools.length} tools the model may call`,
    detail: body, // the API key travels in a header and is not part of this
  });

  const started = Date.now();
  try {
    const res = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}`},
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(45_000),
    });
    if (!res.ok) {
      throw new Error(`Gateway responded ${res.status}: ${(await res.text()).slice(0, 300)}`);
    }
    const data = (await res.json()) as {choices?: {message?: ChatMessage}[]; usage?: unknown};
    const message = data.choices?.[0]?.message;
    if (!message) throw new Error('Gateway response had no choices[0].message');

    const calls = message.tool_calls ?? [];
    emit(
      calls.length
        ? {
            from: 'llm',
            to: 'server',
            kind: 'llm_tool_call',
            title: `tool_calls: ${calls.map(c => `${c.function.name}(${c.function.arguments === '{}' ? '' : c.function.arguments})`).join(', ')}`,
            summary: 'The model chose a tool, so this turn gets a widget. It sent a tool name and arguments, not UI.',
            detail: {message, usage: data.usage},
            ms: Date.now() - started,
          }
        : {
            from: 'llm',
            to: 'server',
            kind: 'llm_text',
            title: `text: “${cleanText(message.content).slice(0, 90)}”`,
            summary: 'No tool call, so this is plain text for the chat bubble.',
            detail: {message, usage: data.usage},
            ms: Date.now() - started,
          },
    );
    return message;
  } catch (err) {
    const e = err as Error & {cause?: {code?: string}};
    emit({
      from: 'llm',
      to: 'server',
      kind: 'error',
      title: 'LLM call failed',
      summary: [e.message, e.cause?.code].filter(Boolean).join(' — '),
      ms: Date.now() - started,
    });
    throw err;
  }
}

/** Removes inline reasoning some models emit, and trims. */
const cleanText = (text: string | null | undefined) => (text ?? '').replace(/<think>[\s\S]*?(<\/think>|$)/g, '').trim();

export async function handleMessageLlm(session: Session, userText: string, emit: Emit = noTrace): Promise<AgentReply> {
  // Work on a copy so a failed call leaves the session history untouched.
  const turn: ChatMessage[] = [{role: 'user', content: userText}];
  const reply: AgentReply = {a2ui: []};
  let defaultText: string | undefined;

  for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
    const message = await chatCompletion([{role: 'system', content: systemPrompt()}, ...session.history, ...turn], emit, round + 1);
    const calls = round < MAX_TOOL_ROUNDS ? (message.tool_calls ?? []) : [];
    turn.push({role: 'assistant', content: message.content ?? null, ...(calls.length ? {tool_calls: calls} : {})});

    if (calls.length === 0) {
      reply.text = cleanText(message.content) || defaultText;
      break;
    }

    for (const call of calls) {
      let result: unknown;
      try {
        const args = call.function.arguments ? JSON.parse(call.function.arguments) : {};
        const out = runTool(session, call.function.name, args && typeof args === 'object' ? args : {});
        reply.a2ui.push(...out.reply.a2ui);
        reply.suggestions = out.reply.suggestions;
        defaultText = out.reply.text;
        result = out.result;
        emit({
          from: 'server',
          to: 'server',
          kind: 'tool',
          title: `run ${call.function.name}()`,
          summary: `Our code, not the model: reads the bank data and picks the fixed template for ${componentOf(out.reply.a2ui)}.`,
          detail: {arguments: args, result},
        });
        emit({
          from: 'server',
          to: 'server',
          kind: 'a2ui',
          title: 'build A2UI messages',
          summary: describeA2ui(out.reply.a2ui),
          detail: out.reply.a2ui,
        });
      } catch (err) {
        result = {error: (err as Error).message};
      }
      turn.push({role: 'tool', tool_call_id: call.id, content: JSON.stringify(result)});
    }
  }

  if (!reply.text && reply.a2ui.length === 0) {
    reply.text = 'I can show your balances, list recent transactions, break down your spending, or start a transfer.';
    reply.suggestions = DEFAULT_SUGGESTIONS;
  }

  session.history.push(...turn);
  trimHistory(session);
  return reply;
}

/** Keeps the history bounded without splitting an assistant tool call from its results. */
function trimHistory(session: Session) {
  const h = session.history;
  while (h.length > MAX_HISTORY || (h.length && h[0].role !== 'user')) h.shift();
}
