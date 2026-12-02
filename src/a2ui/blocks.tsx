// Building blocks: the small parts every banking component is assembled from.
//
// Three layers:
//   1. Building blocks (this file)  — Button, KeyValue, Amount, SubText…
//   2. Library components (catalog.tsx) — TransferForm, AccountList… built from blocks
//   3. Widgets in the chat — a library component + data, chosen by the AI
//
// Blocks are NOT in the A2UI catalog on purpose: only our developers compose
// them. The AI can pick a finished library component, never loose buttons.
//
// Every block tags its root element with data-block="<Name>", which is how
// Explain mode finds, counts and outlines them inside a live widget.

import type {CSSProperties, ReactNode} from 'react';

export const BLOCKS: Record<string, string> = {
  Card: 'The shell around every widget: border, padding, title.',
  Stepper: 'Progress through a flow: Details › Review › Done.',
  Button: 'Every action button: primary, default or quiet.',
  Field: 'A labelled form control.',
  PickerCard: 'A tappable card that shows the current choice and opens a list.',
  SegmentedTabs: 'Switches between two or three groups of options.',
  AmountBox: 'A large money input with its currency and a helper line.',
  KeyValue: 'A label on the left, its value on the right.',
  ListRow: 'One row of a list: lead, title, sub-text, amount.',
  SubText: 'Small muted secondary line under a title or value.',
  Amount: 'Money, formatted and coloured by sign.',
  BigAmount: 'The headline figure of a review or receipt.',
  Pill: 'A small rounded tag, e.g. a category.',
  ErrorNote: 'A validation or failure message.',
  StatTile: 'One headline number with its label.',
};

const usd = (n: unknown) => Number(n ?? 0).toLocaleString('en-US', {style: 'currency', currency: 'USD'});

const STEPS = ['Details', 'Review', 'Done'];

export function Stepper({step}: {step: number}) {
  return (
    <ol className="bk-steps" aria-label="Progress" data-block="Stepper">
      {STEPS.map((label, i) => (
        <li key={label} className={i < step ? 'is-done' : i === step ? 'is-current' : ''} aria-current={i === step ? 'step' : undefined}>
          <span className="bk-step-dot">{i < step ? '✓' : i + 1}</span>
          {label}
        </li>
      ))}
    </ol>
  );
}

/** `name` marks which library component this card is the root of, so Explain mode can outline nested components. */
export function Card(props: {
  title?: string;
  step?: number;
  className?: string;
  name?: string;
  /** URL of an approved background image. The card adds a scrim so text stays readable. */
  backgroundImage?: string;
  onClose?: () => void;
  children: ReactNode;
}) {
  return (
    <section
      className={`bk-card ${props.backgroundImage ? 'has-bg' : ''} ${props.className ?? ''}`}
      style={props.backgroundImage ? ({'--bk-bg-image': `url("${props.backgroundImage}")`} as CSSProperties) : undefined}
      data-block="Card"
      data-component={props.name}
    >
      {props.title && (
        <header className="bk-card-head">
          <h3>{props.title}</h3>
          {props.step !== undefined && <Stepper step={props.step} />}
          {props.onClose && (
            <button type="button" className="bk-close" aria-label="Cancel" onClick={props.onClose}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <path d="M6 6l12 12M18 6 6 18" />
              </svg>
            </button>
          )}
        </header>
      )}
      {props.children}
    </section>
  );
}

export function Button(props: {variant?: 'default' | 'primary' | 'quiet'; submit?: boolean; wide?: boolean; onClick?: () => void; children: ReactNode}) {
  const variant = props.variant ?? 'default';
  return (
    <button
      type={props.submit ? 'submit' : 'button'}
      className={`bk-btn ${variant === 'default' ? '' : `bk-btn-${variant}`} ${props.wide ? 'bk-btn-wide' : ''}`}
      onClick={props.onClick}
      data-block="Button"
    >
      {props.children}
    </button>
  );
}

export function SubText({children}: {children: ReactNode}) {
  return <small data-block="SubText">{children}</small>;
}

export function Amount(props: {value: number; signed?: boolean; tone?: 'auto' | 'none'}) {
  const tone = props.tone === 'none' ? '' : props.value > 0 && props.signed ? 'is-positive' : props.value < 0 && !props.signed ? 'is-negative' : '';
  return (
    <span className={`bk-amount ${tone}`} data-block="Amount">
      {props.signed && props.value > 0 ? '+' : ''}
      {usd(props.value)}
    </span>
  );
}

export function BigAmount(props: {value: unknown; success?: boolean; suffix?: string}) {
  return (
    <p className={`bk-hero ${props.success ? 'bk-hero-success' : ''}`} data-block="BigAmount">
      {props.success && (
        <span className="bk-check" aria-hidden="true">
          ✓
        </span>
      )}
      {usd(props.value)}
      {props.suffix ? ` ${props.suffix}` : ''}
    </p>
  );
}

export function Pill({children}: {children: ReactNode}) {
  return (
    <span className="bk-pill" data-block="Pill">
      {children}
    </span>
  );
}

export function KeyValue(props: {label: string; sub?: ReactNode; mono?: boolean; total?: boolean; children: ReactNode}) {
  return (
    <div className={`bk-kv ${props.total ? 'bk-total' : ''}`} data-block="KeyValue">
      <dt>{props.label}</dt>
      <dd className={props.mono ? 'bk-mono' : undefined}>
        {props.children}
        {props.sub && <SubText>{props.sub}</SubText>}
      </dd>
    </div>
  );
}

export function ListRow(props: {lead: ReactNode; title: ReactNode; sub?: ReactNode; trail: ReactNode}) {
  return (
    <li data-block="ListRow">
      {props.lead}
      <span className="bk-list-main">
        {props.title}
        {props.sub}
      </span>
      {props.trail}
    </li>
  );
}

export function Field(props: {label: string; hint?: string; children: ReactNode}) {
  return (
    <label data-block="Field">
      <span>
        {props.label} {props.hint && <em>({props.hint})</em>}
      </span>
      {props.children}
    </label>
  );
}

export function ErrorNote({message}: {message?: string}) {
  if (!message) return null;
  return (
    <p className="bk-error" role="alert" data-block="ErrorNote">
      {message}
    </p>
  );
}

export function StatTile(props: {label: string; value: number; tone?: 'positive' | 'negative' | 'neutral'}) {
  return (
    <div className={`bk-stat ${props.tone === 'positive' ? 'is-positive' : props.tone === 'negative' ? 'is-negative' : ''}`} data-block="StatTile">
      <span>{props.label}</span>
      <b>{usd(props.value)}</b>
    </div>
  );
}

const Chevron = () => (
  <svg className="bk-chevron" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="m6 9 6 6 6-6" />
  </svg>
);

/**
 * Shows the current choice as a card. A real <select> sits invisibly on top,
 * so keyboard, screen readers and phones get the native picker.
 */
export function PickerCard(props: {
  label: string;
  title: ReactNode;
  sub?: ReactNode;
  meta?: ReactNode;
  lead?: ReactNode;
  value: string;
  onChange: (value: string) => void;
  children: ReactNode;
}) {
  return (
    <div className="bk-picker" data-block="PickerCard">
      <span className="bk-picker-label">{props.label}</span>
      <span className="bk-picker-card">
        {props.lead}
        <span className="bk-picker-main">
          <b>{props.title}</b>
          {props.sub && <SubText>{props.sub}</SubText>}
          {props.meta && <span className="bk-picker-meta">{props.meta}</span>}
        </span>
        <Chevron />
        <select aria-label={props.label} value={props.value} onChange={e => props.onChange(e.target.value)}>
          {props.children}
        </select>
      </span>
    </div>
  );
}

export function SegmentedTabs(props: {label: string; options: string[]; value: string; onChange: (value: string) => void}) {
  return (
    <div className="bk-tabs" role="tablist" aria-label={props.label} data-block="SegmentedTabs">
      {props.options.map(option => (
        <button key={option} type="button" role="tab" aria-selected={option === props.value} onClick={() => props.onChange(option)}>
          {option}
        </button>
      ))}
    </div>
  );
}

export function AmountBox(props: {label: string; currency: string; value: string; onChange: (value: string) => void; hint?: ReactNode}) {
  return (
    <label className="bk-amountbox" data-block="AmountBox">
      <span className="bk-picker-label">{props.label}</span>
      <span className="bk-amountbox-field">
        <input inputMode="decimal" placeholder="0.00" autoComplete="off" value={props.value} onChange={e => props.onChange(e.target.value)} />
        <span>{props.currency}</span>
      </span>
      {props.hint && <span className="bk-amountbox-hint">{props.hint}</span>}
    </label>
  );
}
