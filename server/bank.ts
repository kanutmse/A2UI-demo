// Mock core-banking API. Everything is in memory and resets on restart.

export interface Account {
  id: string;
  name: string;
  type: 'checking' | 'savings' | 'credit';
  mask: string;
  balance: number;
}

export interface Payee {
  id: string;
  name: string;
  detail: string;
}

export interface Transaction {
  id: string;
  accountId: string;
  date: string; // ISO date
  description: string;
  category: string;
  amount: number; // negative = money out
}

export interface Recipient {
  id: string;
  name: string;
  detail: string;
  group: 'My accounts' | 'Saved payees';
}

const accounts: Account[] = [
  {id: 'acc-checking', name: 'Everyday Checking', type: 'checking', mask: '4821', balance: 5240.18},
  {id: 'acc-savings', name: 'Rainy Day Savings', type: 'savings', mask: '9034', balance: 18650.0},
  {id: 'acc-credit', name: 'Platinum Card', type: 'credit', mask: '1177', balance: -842.67},
];

const payees: Payee[] = [
  {id: 'pay-sarah', name: 'Sarah Chen', detail: 'Demo Bank •••• 2290'},
  {id: 'pay-landlord', name: 'Oakwood Properties', detail: 'First Union •••• 7714'},
  {id: 'pay-mike', name: 'Mike Alvarez', detail: 'Coastal CU •••• 5502'},
];

const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);

let txSeq = 100;
const transactions: Transaction[] = [
  {id: 't1', accountId: 'acc-checking', date: daysAgo(1), description: 'Green Basket Market', category: 'Groceries', amount: -86.42},
  {id: 't2', accountId: 'acc-checking', date: daysAgo(2), description: 'Payroll — Acme Corp', category: 'Income', amount: 3200.0},
  {id: 't3', accountId: 'acc-checking', date: daysAgo(3), description: 'Metro Transit', category: 'Transport', amount: -42.0},
  {id: 't4', accountId: 'acc-checking', date: daysAgo(4), description: 'Oakwood Properties', category: 'Housing', amount: -1450.0},
  {id: 't5', accountId: 'acc-checking', date: daysAgo(6), description: 'Blue Bottle Cafe', category: 'Dining', amount: -14.75},
  {id: 't6', accountId: 'acc-checking', date: daysAgo(7), description: 'City Power & Light', category: 'Utilities', amount: -118.3},
  {id: 't7', accountId: 'acc-checking', date: daysAgo(9), description: 'Luigi’s Trattoria', category: 'Dining', amount: -64.2},
  {id: 't8', accountId: 'acc-checking', date: daysAgo(11), description: 'Green Basket Market', category: 'Groceries', amount: -132.87},
  {id: 't9', accountId: 'acc-savings', date: daysAgo(5), description: 'Interest payment', category: 'Income', amount: 41.12},
  {id: 't10', accountId: 'acc-savings', date: daysAgo(14), description: 'Transfer from Everyday Checking', category: 'Transfer', amount: 500.0},
  {id: 't11', accountId: 'acc-credit', date: daysAgo(2), description: 'StreamFlix', category: 'Entertainment', amount: -15.99},
  {id: 't12', accountId: 'acc-credit', date: daysAgo(8), description: 'Skyline Airlines', category: 'Travel', amount: -412.5},
];

export const bank = {
  accounts: () => accounts,
  account: (id: string) => accounts.find(a => a.id === id),
  payees: () => payees,

  /** Accounts money can be sent from (no credit cards). */
  fundingAccounts: () => accounts.filter(a => a.type !== 'credit'),

  recipients(): Recipient[] {
    return [
      ...accounts.map(a => ({id: a.id, name: a.name, detail: `•••• ${a.mask}`, group: 'My accounts' as const})),
      ...payees.map(p => ({id: p.id, name: p.name, detail: p.detail, group: 'Saved payees' as const})),
    ];
  },
  recipient(id: string) {
    return this.recipients().find(r => r.id === id);
  },

  transactions(accountId?: string, limit = 8): Transaction[] {
    return transactions
      .filter(t => !accountId || t.accountId === accountId)
      .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id))
      .slice(0, limit);
  },

  spendingByCategory(): {category: string; total: number}[] {
    const totals = new Map<string, number>();
    for (const t of transactions) {
      if (t.amount >= 0 || t.category === 'Transfer') continue;
      totals.set(t.category, (totals.get(t.category) ?? 0) + -t.amount);
    }
    return [...totals].map(([category, total]) => ({category, total})).sort((a, b) => b.total - a.total);
  },

  /** Headline figures for the overview dashboard. */
  summary() {
    const cash = accounts.filter(a => a.type !== 'credit').reduce((s, a) => s + a.balance, 0);
    const owed = accounts.filter(a => a.type === 'credit').reduce((s, a) => s + Math.min(0, a.balance), 0);
    const income = transactions.filter(t => t.category === 'Income').reduce((s, t) => s + t.amount, 0);
    const spent = this.spendingByCategory().reduce((s, c) => s + c.total, 0);
    return {net: round(cash + owed), cash: round(cash), owed: round(owed), income: round(income), spent: round(spent)};
  },

  /** Moves money. Throws on any rule violation — callers must validate first for a nice message. */
  transfer(fromId: string, toId: string, amount: number, note: string) {
    const from = this.account(fromId);
    const to = this.recipient(toId);
    if (!from || !to) throw new Error('Unknown account');
    if (from.balance < amount) throw new Error('Insufficient funds');

    const today = daysAgo(0);
    from.balance = round(from.balance - amount);
    transactions.push({
      id: `t${++txSeq}`,
      accountId: from.id,
      date: today,
      description: `Transfer to ${to.name}${note ? ` — ${note}` : ''}`,
      category: 'Transfer',
      amount: -amount,
    });

    const internal = this.account(toId);
    if (internal) {
      internal.balance = round(internal.balance + amount);
      transactions.push({
        id: `t${++txSeq}`,
        accountId: internal.id,
        date: today,
        description: `Transfer from ${from.name}${note ? ` — ${note}` : ''}`,
        category: 'Transfer',
        amount,
      });
    }

    return {
      reference: `TRF-${Date.now().toString(36).toUpperCase().slice(-8)}`,
      date: new Date().toISOString(),
      newBalance: from.balance,
    };
  },
};

const round = (n: number) => Math.round(n * 100) / 100;
