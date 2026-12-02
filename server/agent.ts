// The banking "agent". It turns a user message or a UI action into
// (text + A2UI messages). Chat messages are routed by the LLM (see llm.ts) when
// one is configured; the rule-based router below is the offline fallback.
// Either way, everything downstream (templates, flow state, rendering) is the same.
//
// The important design rule: for static flows the agent only CHOOSES a template
// and FILLS its data model. It never authors the layout.

import {bank} from './bank.ts';
import {
  ACCOUNTS_TEMPLATE,
  TRANSACTIONS_TEMPLATE,
  OVERVIEW_TEMPLATE,
  SPENDING_TEMPLATE,
  TRANSFER_TEMPLATES,
  createSurface,
  updateComponents,
  updateDataModel,
  type A2uiMessage,
} from './templates.ts';
import type {ChatMessage} from './llm.ts';
import {noTrace, type Emit} from './trace.ts';

export interface AgentReply {
  text?: string;
  a2ui: A2uiMessage[];
  suggestions?: string[];
}

interface PendingTransfer {
  fromId: string;
  toId: string;
  amount: number;
  note: string;
}

interface TransferFlow {
  step: 'form' | 'review' | 'done' | 'cancelled';
  pending?: PendingTransfer;
}

export interface Session {
  surfaceSeq: number;
  transfers: Map<string, TransferFlow>; // keyed by surfaceId
  history: ChatMessage[]; // LLM conversation memory
}

export const newSession = (): Session => ({surfaceSeq: 0, transfers: new Map(), history: []});

export const DEFAULT_SUGGESTIONS = ['Show my balances', 'Transfer money', 'Recent transactions', 'Where did my money go?'];

// ---------------------------------------------------------------------------
// Chat messages — rule-based fallback
// ---------------------------------------------------------------------------

export function handleMessageRules(session: Session, text: string): AgentReply {
  const intent = detectIntent(text);
  switch (intent.kind) {
    case 'transfer':
      return startTransfer(session, intent.prefill);
    case 'overview':
      return showOverview(session);
    case 'spending':
      return showSpending(session);
    case 'transactions':
      return showTransactions(session, intent.accountId);
    case 'accounts':
      return showAccounts(session);
    default:
      return {
        text: 'I can show your balances, list recent transactions, break down your spending, or move money between accounts and saved payees.',
        a2ui: [],
        suggestions: DEFAULT_SUGGESTIONS,
      };
  }
}

type Intent =
  | {kind: 'transfer'; prefill: Partial<{fromId: string; toId: string; amount: string}>}
  | {kind: 'overview'}
  | {kind: 'spending'}
  | {kind: 'transactions'; accountId?: string}
  | {kind: 'accounts'}
  | {kind: 'help'};

function detectIntent(raw: string): Intent {
  const text = raw.toLowerCase();

  if (/\b(transfer|send|pay|move|wire)\b/.test(text)) {
    const amount = text.match(/\$?\s*(\d[\d,]*(?:\.\d{1,2})?)/)?.[1]?.replace(/,/g, '');
    const [, toPart = ''] = text.match(/\bto\s+(.+?)(?:\s+from\b|$)/) ?? [];
    const [, fromPart = ''] = text.match(/\bfrom\s+(.+?)(?:\s+to\b|$)/) ?? [];
    return {
      kind: 'transfer',
      prefill: {
        amount,
        toId: matchByName(toPart, bank.recipients()),
        fromId: matchByName(fromPart, bank.fundingAccounts()),
      },
    };
  }
  if (/\b(overview|summary|dashboard|snapshot|at a glance|how am i doing)\b/.test(text)) return {kind: 'overview'};
  if (/\b(spend|spent|spending|breakdown|budget|money go)\b/.test(text)) return {kind: 'spending'};
  if (/\b(transactions?|history|activity|statement|recent|purchases?)\b/.test(text)) {
    return {kind: 'transactions', accountId: matchByName(text, bank.accounts())};
  }
  if (/\b(balances?|accounts?|how much)\b/.test(text)) return {kind: 'accounts'};
  return {kind: 'help'};
}

/** Finds the entry whose name shares a word (3+ letters) with the phrase. */
function matchByName<T extends {id: string; name: string}>(phrase: string, items: T[]): string | undefined {
  if (!phrase.trim()) return undefined;
  return items.find(item =>
    item.name
      .toLowerCase()
      .split(/\W+/)
      .some(word => word.length >= 3 && new RegExp(`\\b${word}\\b`).test(phrase)),
  )?.id;
}

// ---------------------------------------------------------------------------
// Read-only widgets
// ---------------------------------------------------------------------------

export function showAccounts(session: Session): AgentReply {
  const id = nextSurface(session, 'accounts');
  return {
    text: 'Here are your accounts.',
    a2ui: [createSurface(id), updateComponents(id, ACCOUNTS_TEMPLATE), updateDataModel(id, '/', {accounts: bank.accounts()})],
    suggestions: ['Transfer money', 'Recent transactions'],
  };
}

export function showTransactions(session: Session, accountId?: string): AgentReply {
  const id = nextSurface(session, 'transactions');
  const account = accountId ? bank.account(accountId) : undefined;
  return {
    text: account ? `Latest activity on ${account.name}.` : 'Here is your latest activity across all accounts.',
    a2ui: [
      createSurface(id),
      updateComponents(id, TRANSACTIONS_TEMPLATE),
      updateDataModel(id, '/', {
        title: account ? `${account.name} •••• ${account.mask}` : 'All accounts',
        transactions: bank.transactions(account?.id),
      }),
    ],
    suggestions: ['Where did my money go?', 'Show my balances'],
  };
}

export function showOverview(session: Session): AgentReply {
  const id = nextSurface(session, 'overview');
  const s = bank.summary();
  const categories = bank.spendingByCategory();
  return {
    text: 'Here is your money at a glance.',
    a2ui: [
      createSurface(id),
      updateComponents(id, OVERVIEW_TEMPLATE),
      updateDataModel(id, '/', {
        title: 'Your money at a glance',
        subtitle: 'All accounts · last 14 days',
        net: s.net,
        stats: [
          {label: 'Cash and savings', value: s.cash, tone: 'neutral'},
          {label: 'Card balance', value: s.owed, tone: 'negative'},
          {label: 'Money in', value: s.income, tone: 'positive'},
          {label: 'Money out', value: -s.spent, tone: 'neutral'},
        ],
        accounts: bank.accounts(),
        spending: {title: 'Spending by category', period: 'Last 14 days', categories, total: s.spent},
        activity: {title: 'Latest activity', transactions: bank.transactions(undefined, 5)},
      }),
    ],
    suggestions: ['Transfer money', 'Recent transactions'],
  };
}

export function showSpending(session: Session): AgentReply {
  const id = nextSurface(session, 'spending');
  const rows = bank.spendingByCategory();
  return {
    text: `Your biggest category is ${rows[0]?.category ?? 'nothing yet'}.`,
    a2ui: [
      createSurface(id),
      updateComponents(id, SPENDING_TEMPLATE),
      updateDataModel(id, '/', {
        title: 'Spending by category',
        period: 'Last 14 days · all accounts',
        categories: rows,
        total: rows.reduce((sum, r) => sum + r.total, 0),
      }),
    ],
    suggestions: ['Recent transactions', 'Transfer money'],
  };
}

// ---------------------------------------------------------------------------
// Transfer flow (static): form → review → receipt, always the same templates
// ---------------------------------------------------------------------------

export function startTransfer(session: Session, prefill: Partial<{fromId: string; toId: string; amount: string}>): AgentReply {
  const id = nextSurface(session, 'transfer');
  session.transfers.set(id, {step: 'form'});
  const funding = bank.fundingAccounts();
  return {
    text: 'Sure — fill in the details and I’ll show you a summary before anything moves.',
    a2ui: [
      createSurface(id),
      updateComponents(id, TRANSFER_TEMPLATES.form),
      updateDataModel(id, '/', {
        options: {accounts: funding, recipients: bank.recipients()},
        form: {
          fromId: prefill.fromId ?? funding[0].id,
          toId: prefill.toId ?? '',
          amount: prefill.amount ?? '',
          note: '',
        },
        error: '',
      }),
    ],
  };
}

export function handleAction(
  session: Session,
  action: {name: string; surfaceId: string; context?: Record<string, unknown>},
  emit: Emit = noTrace,
): AgentReply {
  const {name, surfaceId, context = {}} = action;

  if (name === 'overview.transfer') {
    note(session, 'The user pressed “Transfer money” on the overview; a transfer form was opened.');
    return {...startTransfer(session, {}), text: undefined};
  }
  if (name === 'transactions.show') {
    return showTransactions(session, typeof context.accountId === 'string' ? context.accountId : undefined);
  }

  const flow = session.transfers.get(surfaceId);
  if (!name.startsWith('transfer.') || !flow) return {text: 'That action is no longer available.', a2ui: []};
  if (flow.step === 'done' || flow.step === 'cancelled') return {a2ui: []};

  switch (name) {
    case 'transfer.review': {
      const result = validateTransfer(context);
      if ('error' in result) return {a2ui: [updateDataModel(surfaceId, '/error', result.error)]};

      // The server keeps the pending transfer. Confirm executes THIS, never values from the client.
      flow.step = 'review';
      flow.pending = result;
      const from = bank.account(result.fromId)!;
      const to = bank.recipient(result.toId)!;
      const background = reviewBackground(result);
      emit({
        from: 'server',
        to: 'server',
        kind: 'rule',
        title: `business rule: background = "${background}"`,
        summary:
          background === 'premium'
            ? 'Amount is $1,000 or more. Only this key is sent; the app decides which picture it means.'
            : `Recipient is ${background === 'savings' ? 'one of the customer’s own accounts' : 'a saved payee'}. Only this key is sent; the app decides which picture it means.`,
        detail: {rule: 'amount >= 1000 → premium; own account → savings; otherwise → payee', amount: result.amount, recipient: to.name, key: background},
      });
      return {
        a2ui: [
          updateDataModel(surfaceId, '/error', ''),
          updateDataModel(surfaceId, '/review', {
            from: {name: from.name, detail: `•••• ${from.mask}`},
            to: {name: to.name, detail: to.detail},
            amount: result.amount,
            fee: 0,
            note: result.note,
            balanceAfter: Math.round((from.balance - result.amount) * 100) / 100,
            arrival: bank.account(result.toId) ? 'Instantly' : 'Within 1 business day',
            background,
          }),
          updateComponents(surfaceId, TRANSFER_TEMPLATES.review),
        ],
      };
    }

    case 'transfer.edit':
      flow.step = 'form';
      flow.pending = undefined;
      return {a2ui: [updateDataModel(surfaceId, '/error', ''), updateComponents(surfaceId, TRANSFER_TEMPLATES.form)]};

    case 'transfer.cancel':
      flow.step = 'cancelled';
      flow.pending = undefined;
      note(session, 'The user cancelled the transfer form. No money moved.');
      return {
        a2ui: [updateComponents(surfaceId, TRANSFER_TEMPLATES.cancelled)],
        suggestions: DEFAULT_SUGGESTIONS,
      };

    case 'transfer.confirm': {
      if (flow.step !== 'review' || !flow.pending) return {a2ui: []};
      const p = flow.pending;
      const from = bank.account(p.fromId)!;
      const to = bank.recipient(p.toId)!;
      try {
        const result = bank.transfer(p.fromId, p.toId, p.amount, p.note);
        flow.step = 'done';
        flow.pending = undefined;
        note(session, `Transfer completed: ${usd(p.amount)} from ${from.name} to ${to.name}, reference ${result.reference}.`);
        return {
          text: `Done — ${usd(p.amount)} is on its way to ${to.name}.`,
          a2ui: [
            updateDataModel(surfaceId, '/receipt', {
              reference: result.reference,
              date: result.date,
              amount: p.amount,
              from: {name: from.name, detail: `•••• ${from.mask}`},
              to: {name: to.name, detail: to.detail},
              fromId: from.id,
              note: p.note,
              newBalance: result.newBalance,
            }),
            updateComponents(surfaceId, TRANSFER_TEMPLATES.receipt),
          ],
          suggestions: ['Show my balances', 'Recent transactions'],
        };
      } catch (err) {
        return {a2ui: [updateDataModel(surfaceId, '/error', (err as Error).message)]};
      }
    }
  }
  return {a2ui: []};
}

/**
 * Which background the review step shows. A business rule in our code: the
 * model has no say in it. Returns a key; the app maps keys to approved images.
 */
function reviewBackground(t: PendingTransfer): 'premium' | 'savings' | 'payee' {
  if (t.amount >= 1000) return 'premium';
  return bank.account(t.toId) ? 'savings' : 'payee';
}

function validateTransfer(ctx: Record<string, unknown>): PendingTransfer | {error: string} {
  const fromId = String(ctx.fromId ?? '');
  const toId = String(ctx.toId ?? '');
  const amountText = String(ctx.amount ?? '').replace(/[$,\s]/g, '');
  const note = String(ctx.note ?? '').trim().slice(0, 80);

  const from = bank.fundingAccounts().find(a => a.id === fromId);
  if (!from) return {error: 'Choose an account to send from.'};
  if (!bank.recipient(toId)) return {error: 'Choose who to send to.'};
  if (fromId === toId) return {error: 'From and To can’t be the same account.'};
  if (!/^\d+(\.\d{1,2})?$/.test(amountText)) return {error: 'Enter a valid amount, e.g. 250.00.'};
  const amount = Number(amountText);
  if (amount <= 0) return {error: 'Amount must be greater than zero.'};
  if (amount > 10_000) return {error: 'The limit per transfer is $10,000.00.'};
  if (amount > from.balance) return {error: `Not enough funds — ${from.name} has ${usd(from.balance)} available.`};
  return {fromId, toId, amount, note};
}

/** Records a widget outcome in the LLM history (only once a conversation exists). */
function note(session: Session, text: string) {
  if (session.history.length) session.history.push({role: 'assistant', content: `(Note: ${text})`});
}

const nextSurface = (session: Session, kind: string) => `${kind}-${++session.surfaceSeq}`;
const usd = (n: number) => n.toLocaleString('en-US', {style: 'currency', currency: 'USD'});
