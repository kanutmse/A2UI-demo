// A2UI v1.0 message builders.
//
// Every surface is a TEMPLATE: the component tree is a constant that the agent
// never writes or alters. Only the data model changes between runs, so each
// widget looks identical every single time. There is no free-form composition:
// the client catalog contains banking components only, so anything else is
// rejected by the renderer.

export const CATALOG_ID = 'https://demo-bank.example/catalogs/banking/v1';
const VERSION = '1.0' as const;

export type A2uiMessage = Record<string, unknown>;
type Component = {id: string; component: string; [prop: string]: unknown};

const path = (p: string) => ({'@path': p});
const event = (name: string, context?: Record<string, unknown>) => ({event: {name, ...(context ? {context} : {})}});

export const createSurface = (surfaceId: string): A2uiMessage => ({
  version: VERSION,
  createSurface: {surfaceId, catalogId: CATALOG_ID},
});
export const updateComponents = (surfaceId: string, components: Component[]): A2uiMessage => ({
  version: VERSION,
  updateComponents: {surfaceId, components},
});
export const updateDataModel = (surfaceId: string, p: string, value: unknown): A2uiMessage => ({
  version: VERSION,
  updateDataModel: {surfaceId, path: p, value},
});

// ---------------------------------------------------------------------------
// Fixed templates
// ---------------------------------------------------------------------------

/** Transfer flow: one surface, three fixed screens swapped in place. */
export const TRANSFER_TEMPLATES = {
  form: [
    {
      id: 'root',
      component: 'TransferForm',
      accounts: path('/options/accounts'),
      recipients: path('/options/recipients'),
      fromId: path('/form/fromId'),
      toId: path('/form/toId'),
      amount: path('/form/amount'),
      note: path('/form/note'),
      error: path('/error'),
      onSubmit: event('transfer.review', {
        fromId: path('/form/fromId'),
        toId: path('/form/toId'),
        amount: path('/form/amount'),
        note: path('/form/note'),
      }),
      onCancel: event('transfer.cancel'),
    },
  ],
  review: [
    {
      id: 'root',
      component: 'TransferReview',
      summary: path('/review'),
      background: path('/review/background'), // a key from an approved list, never a URL
      error: path('/error'),
      onConfirm: event('transfer.confirm'),
      onEdit: event('transfer.edit'),
      onCancel: event('transfer.cancel'),
    },
  ],
  receipt: [
    {
      id: 'root',
      component: 'TransferReceipt',
      receipt: path('/receipt'),
      onViewActivity: event('transactions.show', {accountId: path('/receipt/fromId')}),
    },
  ],
  cancelled: [
    {
      id: 'root',
      component: 'FlowNotice',
      title: 'Transfer cancelled',
      message: 'No money was moved.',
    },
  ],
} satisfies Record<string, Component[]>;

export const ACCOUNTS_TEMPLATE: Component[] = [
  {id: 'root', component: 'AccountList', accounts: path('/accounts')},
];

export const TRANSACTIONS_TEMPLATE: Component[] = [
  {id: 'root', component: 'TransactionList', title: path('/title'), transactions: path('/transactions')},
];

/**
 * A composite: one bigger component whose slots are filled with library
 * components. The same AccountList / SpendingBreakdown / TransactionList that
 * appear on their own are reused here as children, bound to other data paths.
 */
export const OVERVIEW_TEMPLATE: Component[] = [
  {
    id: 'root',
    component: 'MoneyOverview',
    title: path('/title'),
    subtitle: path('/subtitle'),
    net: path('/net'),
    stats: path('/stats'),
    children: ['accounts', 'spending', 'activity'],
    onTransfer: event('overview.transfer'),
  },
  {id: 'accounts', component: 'AccountList', accounts: path('/accounts')},
  {
    id: 'spending',
    component: 'SpendingBreakdown',
    title: path('/spending/title'),
    period: path('/spending/period'),
    categories: path('/spending/categories'),
    total: path('/spending/total'),
  },
  {id: 'activity', component: 'TransactionList', title: path('/activity/title'), transactions: path('/activity/transactions')},
];

export const SPENDING_TEMPLATE: Component[] = [
  {
    id: 'root',
    component: 'SpendingBreakdown',
    title: path('/title'),
    period: path('/period'),
    categories: path('/categories'),
    total: path('/total'),
  },
];
