// The banking component library (layer 2).
//
// Each entry is (1) a Zod schema — the contract the agent's A2UI JSON must meet —
// and (2) a React implementation assembled from the shared building blocks in
// blocks.tsx. The agent can only say "render a TransferReview with this data";
// it cannot restyle it. That is what keeps static flows pixel-consistent.

import {useState} from 'react';
import {z} from 'zod';
import {Catalog} from '@a2ui/web_core';
import {CommonSchemas} from '@a2ui/web_core/v1_0';
import {createComponentImplementation, type ReactCatalogComponent} from '@a2ui/react';
import {
  Amount,
  AmountBox,
  BigAmount,
  Button,
  Card,
  ErrorNote,
  Field,
  KeyValue,
  ListRow,
  PickerCard,
  Pill,
  SegmentedTabs,
  StatTile,
  SubText,
} from './blocks';
import {backgroundFor} from './backgrounds';
import './banking.css';

export const BANKING_CATALOG_ID = 'https://demo-bank.example/catalogs/banking/v1';

const {DynamicString, DynamicNumber, DynamicValue, Action} = CommonSchemas;

const usd = (n: unknown) => Number(n ?? 0).toLocaleString('en-US', {style: 'currency', currency: 'USD'});
const shortDate = (iso: string) => new Date(iso).toLocaleDateString('en-US', {month: 'short', day: 'numeric'});

interface AccountData {
  id: string;
  name: string;
  type: string;
  mask: string;
  balance: number;
}
interface RecipientData {
  id: string;
  name: string;
  detail: string;
  group: string;
}
interface TransactionData {
  id: string;
  date: string;
  description: string;
  category: string;
  amount: number;
}
interface Party {
  name: string;
  detail: string;
}

// --- AccountList ----------------------------------------------------------

const AccountList = createComponentImplementation(
  {name: 'AccountList', schema: z.object({accounts: DynamicValue})},
  ({props}) => {
    const accounts = (props.accounts ?? []) as AccountData[];
    return (
      <Card title="Your accounts" name="AccountList">
        <ul className="bk-list">
          {accounts.map(a => (
            <ListRow
              key={a.id}
              lead={
                <span className="bk-avatar" aria-hidden="true">
                  {a.type[0].toUpperCase()}
                </span>
              }
              title={a.name}
              sub={
                <SubText>
                  {a.type} •••• {a.mask}
                </SubText>
              }
              trail={<Amount value={a.balance} />}
            />
          ))}
        </ul>
      </Card>
    );
  },
);

// --- TransactionList ------------------------------------------------------

const TransactionList = createComponentImplementation(
  {name: 'TransactionList', schema: z.object({title: DynamicString, transactions: DynamicValue})},
  ({props}) => {
    const transactions = (props.transactions ?? []) as TransactionData[];
    return (
      <Card title={props.title ?? 'Transactions'} name="TransactionList">
        {transactions.length === 0 ? (
          <p className="bk-empty">No transactions yet.</p>
        ) : (
          <ul className="bk-list">
            {transactions.map(t => (
              <ListRow
                key={t.id}
                lead={<span className="bk-date">{shortDate(t.date)}</span>}
                title={t.description}
                sub={<Pill>{t.category}</Pill>}
                trail={<Amount value={t.amount} signed />}
              />
            ))}
          </ul>
        )}
      </Card>
    );
  },
);

// --- SpendingBreakdown ----------------------------------------------------

const SpendingBreakdown = createComponentImplementation(
  {
    name: 'SpendingBreakdown',
    schema: z.object({title: DynamicString, period: DynamicString.optional(), categories: DynamicValue, total: DynamicNumber}),
  },
  ({props}) => {
    const categories = (props.categories ?? []) as {category: string; total: number}[];
    const total = Number(props.total ?? 0);
    const max = Math.max(1, ...categories.map(c => c.total));
    return (
      <Card title={props.title ?? 'Spending'} name="SpendingBreakdown">
        {props.period && <p className="bk-caption">{props.period}</p>}
        <ul className="bk-bars">
          {categories.map(c => (
            <li key={c.category}>
              <span className="bk-bar-label">
                {c.category}
                <SubText>{total ? Math.round((c.total / total) * 100) : 0}%</SubText>
              </span>
              <Amount value={c.total} tone="none" />
              <span className="bk-bar" aria-hidden="true">
                <i style={{width: `${(c.total / max) * 100}%`}} />
              </span>
            </li>
          ))}
        </ul>
        <dl className="bk-details">
          <KeyValue label="Total" total>
            {usd(total)}
          </KeyValue>
        </dl>
      </Card>
    );
  },
);

// --- Transfer flow: step 1, form -------------------------------------------

const TransferForm = createComponentImplementation(
  {
    name: 'TransferForm',
    schema: z.object({
      accounts: DynamicValue,
      recipients: DynamicValue,
      fromId: DynamicString,
      toId: DynamicString,
      amount: DynamicString,
      note: DynamicString,
      error: DynamicString.optional(),
      onSubmit: Action,
      onCancel: Action,
    }),
  },
  ({props}) => {
    const accounts = (props.accounts ?? []) as AccountData[];
    const from = accounts.find(a => a.id === props.fromId) ?? accounts[0];
    const recipients = ((props.recipients ?? []) as RecipientData[]).filter(r => r.id !== from?.id);
    const groups = [...new Set(recipients.map(r => r.group))];
    const to = recipients.find(r => r.id === props.toId);

    // Which group of recipients is showing. Follows the chosen recipient until the customer switches tab.
    const [pickedTab, setPickedTab] = useState<string | null>(null);
    const tab = pickedTab ?? to?.group ?? groups[0] ?? '';
    const inTab = recipients.filter(r => r.group === tab);

    return (
      <Card title="Transfer" step={0} name="TransferForm" className="skin-mobile" onClose={() => props.onCancel()}>
        <form
          className="bk-form"
          onSubmit={e => {
            e.preventDefault();
            props.onSubmit();
          }}
        >
          <PickerCard
            label="From"
            title={from?.name ?? 'Choose an account'}
            sub={from ? `${from.type} •••• ${from.mask}` : undefined}
            meta={from ? usd(from.balance) : undefined}
            value={props.fromId ?? ''}
            onChange={props.setFromId}
          >
            {accounts.map(a => (
              <option key={a.id} value={a.id}>
                {a.name} •••• {a.mask} — {usd(a.balance)}
              </option>
            ))}
          </PickerCard>

          <div className="bk-to">
            <span className="bk-picker-label">To</span>
            <SegmentedTabs
              label="Recipient type"
              options={groups}
              value={tab}
              onChange={next => {
                setPickedTab(next);
                if (to && to.group !== next) props.setToId('');
              }}
            />
          </div>
          <PickerCard
            label={tab === 'My accounts' ? 'Account' : 'Payee'}
            lead={
              <span className="bk-avatar" aria-hidden="true">
                {to ? to.name[0].toUpperCase() : '+'}
              </span>
            }
            title={to?.group === tab ? to.name : 'Select a recipient'}
            sub={to?.group === tab ? to.detail : undefined}
            value={to?.group === tab ? to.id : ''}
            onChange={props.setToId}
          >
            <option value="">Select a recipient</option>
            {inTab.map(r => (
              <option key={r.id} value={r.id}>
                {r.name} — {r.detail}
              </option>
            ))}
          </PickerCard>

          <AmountBox
            label="Amount"
            currency="USD"
            value={props.amount ?? ''}
            onChange={props.setAmount}
            hint={
              <>
                {from ? `Available ${usd(from.balance)}` : ''} · No fee ·{' '}
                {tab === 'My accounts' ? 'arrives instantly' : 'arrives within 1 business day'}
              </>
            }
          />

          <Field label="Note" hint="optional">
            <input
              maxLength={80}
              placeholder="What’s it for?"
              autoComplete="off"
              value={props.note ?? ''}
              onChange={e => props.setNote(e.target.value)}
            />
          </Field>
          <ErrorNote message={props.error} />
          <Button variant="primary" submit wide>
            Review transfer
          </Button>
        </form>
      </Card>
    );
  },
);

// --- Transfer flow: step 2, review ------------------------------------------

interface ReviewData {
  from: Party;
  to: Party;
  amount: number;
  fee: number;
  note: string;
  balanceAfter: number;
  arrival: string;
}

const TransferReview = createComponentImplementation(
  {
    name: 'TransferReview',
    schema: z.object({
      summary: DynamicValue,
      // A key such as "premium". Looked up in backgrounds.ts; unknown keys draw nothing.
      background: DynamicString.optional(),
      error: DynamicString.optional(),
      onConfirm: Action,
      onEdit: Action,
      onCancel: Action,
    }),
  },
  ({props}) => {
    const s = (props.summary ?? {}) as Partial<ReviewData>;
    return (
      <Card title="Review transfer" step={1} name="TransferReview" className="skin-mobile" backgroundImage={backgroundFor(props.background)?.src}>
        <BigAmount value={s.amount} />
        <dl className="bk-details">
          <KeyValue label="From" sub={s.from?.detail}>
            {s.from?.name}
          </KeyValue>
          <KeyValue label="To" sub={s.to?.detail}>
            {s.to?.name}
          </KeyValue>
          <KeyValue label="Fee">{s.fee ? usd(s.fee) : 'Free'}</KeyValue>
          <KeyValue label="Arrives">{s.arrival}</KeyValue>
          {s.note && <KeyValue label="Note">{s.note}</KeyValue>}
          <KeyValue label="Balance after">{usd(s.balanceAfter)}</KeyValue>
        </dl>
        <ErrorNote message={props.error} />
        <div className="bk-actions">
          <Button variant="quiet" onClick={() => props.onCancel()}>
            Cancel
          </Button>
          <Button onClick={() => props.onEdit()}>Edit</Button>
          <Button variant="primary" onClick={() => props.onConfirm()}>
            Confirm transfer
          </Button>
        </div>
      </Card>
    );
  },
);

// --- Transfer flow: step 3, receipt -----------------------------------------

interface ReceiptData {
  reference: string;
  date: string;
  amount: number;
  from: Party;
  to: Party;
  note: string;
  newBalance: number;
}

const TransferReceipt = createComponentImplementation(
  {name: 'TransferReceipt', schema: z.object({receipt: DynamicValue, onViewActivity: Action.optional()})},
  ({props}) => {
    const r = (props.receipt ?? {}) as Partial<ReceiptData>;
    return (
      <Card title="Transfer complete" step={3} name="TransferReceipt" className="skin-mobile">
        <BigAmount value={r.amount} success suffix="sent" />
        <dl className="bk-details">
          <KeyValue label="From" sub={r.from?.detail}>
            {r.from?.name}
          </KeyValue>
          <KeyValue label="To" sub={r.to?.detail}>
            {r.to?.name}
          </KeyValue>
          {r.note && <KeyValue label="Note">{r.note}</KeyValue>}
          <KeyValue label="Reference" mono>
            {r.reference}
          </KeyValue>
          <KeyValue label="Date">
            {r.date ? new Date(r.date).toLocaleString('en-US', {dateStyle: 'medium', timeStyle: 'short'}) : ''}
          </KeyValue>
          <KeyValue label="New balance">{usd(r.newBalance)}</KeyValue>
        </dl>
        {props.onViewActivity && (
          <div className="bk-actions">
            <Button onClick={() => props.onViewActivity?.()}>View account activity</Button>
          </div>
        )}
      </Card>
    );
  },
);

// --- FlowNotice (e.g. cancelled) --------------------------------------------

const FlowNotice = createComponentImplementation(
  {name: 'FlowNotice', schema: z.object({title: DynamicString, message: DynamicString.optional()})},
  ({props}) => (
    <Card className="bk-notice" name="FlowNotice">
      <strong>{props.title}</strong>
      {props.message && <span>{props.message}</span>}
    </Card>
  ),
);

// --- MoneyOverview: a composite ---------------------------------------------
// A bigger component whose slots hold library components. It does not re-implement
// accounts, spending or activity: A2UI passes them in as children and buildChild
// renders the very same AccountList / SpendingBreakdown / TransactionList.

interface Stat {
  label: string;
  value: number;
  tone?: 'positive' | 'negative' | 'neutral';
}

const MoneyOverview = createComponentImplementation(
  {
    name: 'MoneyOverview',
    schema: z.object({
      title: DynamicString,
      subtitle: DynamicString.optional(),
      net: DynamicNumber,
      stats: DynamicValue,
      children: CommonSchemas.ChildList,
      onTransfer: Action.optional(),
    }),
  },
  ({props, buildChild}) => {
    const stats = (props.stats ?? []) as Stat[];
    const children = ((props.children ?? []) as unknown[]).map(c =>
      typeof c === 'string' ? {id: c, basePath: undefined} : (c as {id: string; basePath?: string}),
    );
    return (
      <Card className="bk-overview" name="MoneyOverview">
        <header className="bk-overview-head">
          <div>
            <h3>{props.title}</h3>
            {props.subtitle && <SubText>{props.subtitle}</SubText>}
          </div>
          {props.onTransfer && (
            <Button variant="primary" onClick={() => props.onTransfer?.()}>
              Transfer money
            </Button>
          )}
        </header>
        <div className="bk-overview-net">
          <span>Net position</span>
          <BigAmount value={props.net} />
        </div>
        <div className="bk-stats">
          {stats.map(s => (
            <StatTile key={s.label} label={s.label} value={s.value} tone={s.tone} />
          ))}
        </div>
        <div className="bk-overview-grid">
          {children.map(child => (
            <div key={child.id} className="bk-slot">
              {buildChild(child.id, child.basePath)}
            </div>
          ))}
        </div>
      </Card>
    );
  },
);

// --- Catalog ----------------------------------------------------------------
// An allowlist. Only these components exist as far as the renderer is concerned.
// A2UI's generic parts (Card, Row, Text…) and our own building blocks are
// deliberately NOT included, so a message that tries to compose its own layout
// fails validation and is not drawn.

const components: ReactCatalogComponent[] = [
  AccountList,
  TransactionList,
  SpendingBreakdown,
  TransferForm,
  TransferReview,
  TransferReceipt,
  FlowNotice,
  MoneyOverview,
];

export const bankingCatalog = new Catalog<ReactCatalogComponent>(BANKING_CATALOG_ID, '1.0', components, []);
