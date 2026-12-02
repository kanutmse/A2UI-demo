// "Explain" mode: makes the component model visible to a non-technical viewer.
//
//  - WidgetXray wraps each widget in the chat and shows which component it is,
//    its blueprint (fixed) and the data filled into it (varies).
//  - LibraryPanel lists the component library with live "used N×" counts, so
//    reuse is visible as the conversation goes on.
//
// Everything here is derived from the real A2UI messages the agent sent.

import {useEffect, useId, useRef, useState, type ReactNode} from 'react';
import {bankingCatalog} from './a2ui/catalog';
import {BLOCKS} from './a2ui/blocks';
import {BACKGROUNDS} from './a2ui/backgrounds';

type Json = Record<string, unknown>;

export interface SurfaceInfo {
  /** Root component name, e.g. "TransferForm". */
  component: string;
  /** The root component's A2UI definition (the blueprint). */
  blueprint: Json;
  /** All components on the surface (more than one only for composed surfaces). */
  parts: Json[];
  /** The surface's data model as last sent by the agent. */
  data: Json;
}

export interface ExplainState {
  surfaces: Record<string, SurfaceInfo>;
  /** How many times each component has been drawn in this conversation. */
  usage: Record<string, number>;
}

export const emptyExplainState: ExplainState = {surfaces: {}, usage: {}};

interface ComponentDoc {
  title: string;
  what: string;
  flow?: string;
  /** What causes this component to be shown. */
  trigger: string;
  /** For a composite: the library components it holds. */
  contains?: string[];
}

/** The banking component library, in plain language. */
export const LIBRARY: Record<string, ComponentDoc> = {
  MoneyOverview: {
    title: 'Money overview',
    what: 'A dashboard made of other components: totals, accounts, spending, activity.',
    trigger: 'The model calls the tool show_overview.',
    contains: ['AccountList', 'SpendingBreakdown', 'TransactionList'],
  },
  AccountList: {title: 'Account list', what: 'Accounts with their balances.', trigger: 'The model calls the tool show_accounts.'},
  TransactionList: {title: 'Transaction list', what: 'Recent activity for one or all accounts.', trigger: 'The model calls the tool show_transactions, or the customer presses “View account activity” on a receipt.'},
  SpendingBreakdown: {title: 'Spending breakdown', what: 'Spending per category with bars and a total.', trigger: 'The model calls the tool show_spending.'},
  TransferForm: {title: 'Transfer form', what: 'Collects from, to, amount and note.', flow: 'Transfer · step 1', trigger: 'The model calls the tool start_transfer, or the customer presses “Edit” on the review step.'},
  TransferReview: {title: 'Transfer review', what: 'Summary the customer must confirm.', flow: 'Transfer · step 2', trigger: 'The customer presses “Review transfer”. Our flow logic, no LLM.'},
  TransferReceipt: {title: 'Transfer receipt', what: 'Proof of a completed transfer.', flow: 'Transfer · step 3', trigger: 'The customer presses “Confirm transfer”. Our flow logic, no LLM.'},
  FlowNotice: {title: 'Notice', what: 'A short status line, e.g. “cancelled”.', trigger: 'The customer presses “Cancel”. Our flow logic, no LLM.'},
};

const isLibrary = (name: string) => name in LIBRARY;

/** Which building blocks each library component is assembled from (see catalog.tsx). */
export const BUILT_FROM: Record<string, string[]> = {
  MoneyOverview: ['Card', 'SubText', 'BigAmount', 'StatTile', 'Button'],
  AccountList: ['Card', 'ListRow', 'SubText', 'Amount'],
  TransactionList: ['Card', 'ListRow', 'Pill', 'Amount'],
  SpendingBreakdown: ['Card', 'SubText', 'Amount', 'KeyValue'],
  TransferForm: ['Card', 'Stepper', 'PickerCard', 'SegmentedTabs', 'AmountBox', 'SubText', 'Field', 'ErrorNote', 'Button'],
  TransferReview: ['Card', 'Stepper', 'BigAmount', 'KeyValue', 'SubText', 'ErrorNote', 'Button'],
  TransferReceipt: ['Card', 'Stepper', 'BigAmount', 'KeyValue', 'SubText', 'Button'],
  FlowNotice: ['Card'],
};

/** Library components that use a given building block. */
const usersOf = (block: string) => Object.keys(BUILT_FROM).filter(c => BUILT_FROM[c].includes(block));

/** Folds a batch of agent → renderer A2UI messages into the explain state. */
export function trackMessages(state: ExplainState, messages: Json[]): ExplainState {
  const surfaces = {...state.surfaces};
  const usage = {...state.usage};

  for (const m of messages) {
    const uc = m.updateComponents as {surfaceId: string; components: Json[]} | undefined;
    if (uc) {
      const root = uc.components.find(c => c.id === 'root') ?? uc.components[0];
      const component = String(root?.component ?? 'Unknown');
      surfaces[uc.surfaceId] = {
        component,
        blueprint: root ?? {},
        parts: uc.components,
        data: surfaces[uc.surfaceId]?.data ?? {},
      };
      // Every library component drawn counts, including ones nested inside a composite.
      if (!isLibrary(component)) usage.Composed = (usage.Composed ?? 0) + 1;
      for (const part of uc.components) {
        const name = String(part.component);
        if (isLibrary(name)) usage[name] = (usage[name] ?? 0) + 1;
      }
    }

    const ud = m.updateDataModel as {surfaceId: string; path: string; value: unknown} | undefined;
    if (ud && surfaces[ud.surfaceId]) {
      const current = surfaces[ud.surfaceId];
      const keys = ud.path.split('/').filter(Boolean);
      const data = keys.length === 0 ? ((ud.value ?? {}) as Json) : setIn(current.data, keys, ud.value);
      surfaces[ud.surfaceId] = {...current, data};
    }
  }
  return {surfaces, usage};
}

function setIn(obj: Json, keys: string[], value: unknown): Json {
  const [head, ...rest] = keys;
  return {...obj, [head]: rest.length ? setIn((obj[head] as Json) ?? {}, rest, value) : value};
}

const getIn = (obj: unknown, path: string): unknown =>
  path
    .split('/')
    .filter(Boolean)
    .reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Json)[k] : undefined), obj);

/** Turns an internal id (e.g. "pay-sarah") into the name the customer sees, if the data has one. */
function nameForId(id: string, data: Json): string | undefined {
  for (const list of Object.values((data.options as Json) ?? {})) {
    if (!Array.isArray(list)) continue;
    const hit = list.find(item => item && typeof item === 'object' && (item as Json).id === id) as Json | undefined;
    if (hit && typeof hit.name === 'string') return hit.name;
  }
  return undefined;
}

/** A short human-readable preview of a data value. */
function preview(value: unknown, data: Json = {}): string {
  if (typeof value === 'string' && value) return nameForId(value, data) ?? value;
  if (value === undefined || value === null || value === '') return '(empty)';
  if (Array.isArray(value)) return `${value.length} ${value.length === 1 ? 'item' : 'items'}`;
  if (typeof value === 'object') {
    const v = value as Json;
    if (typeof v.name === 'string') return v.name;
    return `${Object.keys(v).length} fields`;
  }
  if (typeof value === 'number') return value.toLocaleString('en-US');
  return String(value);
}

const pathOf = (v: unknown) =>
  v && typeof v === 'object' && typeof (v as Json)['@path'] === 'string' ? ((v as Json)['@path'] as string) : undefined;
const eventOf = (v: unknown) =>
  v && typeof v === 'object' && (v as Json).event ? String(((v as Json).event as Json).name) : undefined;

const humanize = (prop: string) =>
  prop
    .replace(/^on/, '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/Id$/, '')
    .toLowerCase()
    .trim();

// ---------------------------------------------------------------------------
// X-ray frame around one widget
// ---------------------------------------------------------------------------

export function WidgetXray(props: {info?: SurfaceInfo; usage: Record<string, number>; children: ReactNode}) {
  const {info} = props;
  const [open, setOpen] = useState(true);

  // Building blocks actually present in the rendered widget, counted from the DOM
  // (each block tags its root element with data-block).
  const bodyRef = useRef<HTMLDivElement>(null);
  const scope = useId().replace(/[^a-zA-Z0-9]/g, '');
  const [blocks, setBlocks] = useState<[string, number][]>([]);
  const [lit, setLit] = useState<string | null>('all');
  useEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    const count = () => {
      const counts = new Map<string, number>();
      body.querySelectorAll<HTMLElement>('[data-block]').forEach(el => {
        const name = el.dataset.block!;
        counts.set(name, (counts.get(name) ?? 0) + 1);
      });
      const next = [...counts];
      setBlocks(prev => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
    };
    count();
    const observer = new MutationObserver(count);
    observer.observe(body, {childList: true, subtree: true});
    return () => observer.disconnect();
  }, [info?.component]);

  if (!info) return <>{props.children}</>;

  // Library components nested inside this one (only a composite has any).
  const nested = [...new Set(info.parts.slice(1).map(p => String(p.component)).filter(isLibrary))];
  const litComponent = lit?.startsWith('c:') ? lit.slice(2) : null;
  const litBlock = lit && lit !== 'all' && !litComponent ? lit : null;

  const library = isLibrary(info.component);
  const doc = LIBRARY[info.component];
  const used = props.usage[library ? info.component : 'Composed'] ?? 1;

  const slots: {label: string; value: string}[] = [];
  const buttons: {label: string; event: string}[] = [];
  for (const [prop, v] of Object.entries(info.blueprint)) {
    if (prop === 'id' || prop === 'component') continue;
    const event = eventOf(v);
    const path = pathOf(v);
    if (event) buttons.push({label: humanize(prop), event});
    else if (path) {
      const raw = getIn(info.data, path);
      const approved = prop === 'background' && typeof raw === 'string' ? BACKGROUNDS[raw] : undefined;
      slots.push({label: humanize(prop), value: approved ? `“${raw}” → approved image` : preview(raw, info.data)});
    }
    else if (typeof v === 'string') slots.push({label: humanize(prop), value: v});
  }

  const partCounts = new Map<string, number>();
  for (const p of info.parts) partCounts.set(String(p.component), (partCounts.get(String(p.component)) ?? 0) + 1);

  return (
    <div className={`xray ${library ? 'xray-library' : 'xray-composed'}`}>
      <button type="button" className="xray-tag" aria-expanded={open} onClick={() => setOpen(o => !o)}>
        <span className="xray-kind">{library ? 'Library component' : 'Not in the library'}</span>
        <strong>{library ? info.component : 'Generic parts'}</strong>
        <span className="xray-count">
          drawn {used}× {used > 1 ? '· reused' : ''}
        </span>
      </button>

      {blocks.length > 0 && (
        <div className="built-from">
          {nested.length > 0 && (
            <>
              <span className="built-label">Holds components</span>
              {nested.map(name => (
                <button
                  key={name}
                  type="button"
                  className="block-chip comp-chip"
                  aria-pressed={lit === `c:${name}`}
                  title={`${LIBRARY[name]?.what ?? ''} The same component is also shown on its own.`}
                  onClick={() => setLit(l => (l === `c:${name}` ? null : `c:${name}`))}
                >
                  {name}
                </button>
              ))}
              <span className="built-break" />
            </>
          )}
          <span className="built-label">Built from</span>
          <button type="button" className="block-chip" aria-pressed={lit === 'all'} onClick={() => setLit(l => (l === 'all' ? null : 'all'))}>
            All blocks
          </button>
          {blocks.map(([name, n]) => (
            <button
              key={name}
              type="button"
              className="block-chip"
              aria-pressed={lit === name}
              title={`${BLOCKS[name] ?? ''} Used by ${usersOf(name).length} of ${Object.keys(BUILT_FROM).length} library components.`}
              onClick={() => setLit(l => (l === name ? null : name))}
            >
              {name} <b>×{n}</b>
            </button>
          ))}
        </div>
      )}

      {/* Outline the selected building blocks inside this widget only. */}
      {lit && (
        <style>{
          lit === 'all'
            ? `[data-xray="${scope}"] [data-block]{outline:1.5px dashed var(--block);outline-offset:2px}`
            : litComponent
              ? `[data-xray="${scope}"] [data-component="${litComponent}"]{position:relative;outline:2px solid var(--fixed);outline-offset:3px}` +
                `[data-xray="${scope}"] [data-component="${litComponent}"]::after{content:"${litComponent}";position:absolute;top:-10px;right:10px;padding:0 7px;border-radius:5px;background:var(--fixed);color:var(--surface);font:600 10.5px/16px 'Geist Mono',ui-monospace,monospace;white-space:nowrap;z-index:1}`
              : `[data-xray="${scope}"] [data-block="${lit}"]{position:relative;outline:2px solid var(--block);outline-offset:2px;background-color:var(--block-soft)}` +
                `[data-xray="${scope}"] [data-block="${lit}"]::after{content:"${lit}";position:absolute;top:-9px;right:6px;padding:0 6px;border-radius:5px;background:var(--block);color:var(--on-block);font:600 10px/15px 'Geist Mono',ui-monospace,monospace;letter-spacing:0;text-transform:none;white-space:nowrap;z-index:1}`
        }</style>
      )}

      <div className="xray-body" ref={bodyRef} data-xray={scope}>
        {props.children}
      </div>
      {litBlock && (
        <p className="block-note">
          <b>{litBlock}</b>: {BLOCKS[litBlock]} The same code is used by {usersOf(litBlock).length} of{' '}
          {Object.keys(BUILT_FROM).length} library components ({usersOf(litBlock).join(', ')}).
        </p>
      )}
      {litComponent && (
        <p className="block-note comp-note">
          <b>{litComponent}</b> is not rebuilt for this dashboard. It is the same library component the assistant
          shows on its own, placed in a slot and given its own data. Drawn {props.usage[litComponent] ?? 1}× in this
          conversation so far.
        </p>
      )}

      {open && (
        <div className="xray-notes">
          {library ? (
            <>
              <div className="xray-col">
                <h4>
                  <i className="swatch swatch-fixed" /> Blueprint <em>never changes</em>
                </h4>
                <p>
                  {doc.title}: designed once by our team. {doc.flow ? `${doc.flow}.` : ''} The AI cannot alter its
                  layout, wording or buttons.
                </p>
                {buttons.length > 0 && (
                  <ul className="xray-list">
                    {buttons.map(b => (
                      <li key={b.label}>
                        <span>Button</span>
                        <b>{b.label}</b>
                        <code>{b.event}</code>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div className="xray-col">
                <h4>
                  <i className="swatch swatch-data" /> Data <em>changes every time</em>
                </h4>
                <p>Filled in by the AI from the bank’s systems for this request.</p>
                <ul className="xray-list">
                  {slots.map(s => (
                    <li key={s.label}>
                      <span>{s.label}</span>
                      <b>{s.value}</b>
                    </li>
                  ))}
                </ul>
              </div>
            </>
          ) : (
            <div className="xray-col">
              <h4>
                <i className="swatch swatch-composed" /> Layout chosen by the AI <em>for this answer only</em>
              </h4>
              <p>
                No fixed blueprint. Used for one-off questions, never for money movement. Built from{' '}
                {info.parts.length} generic parts:
              </p>
              <div className="xray-parts">
                {[...partCounts].map(([name, n]) => (
                  <span key={name}>
                    {name} ×{n}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
      {open && (
        <details className="raw">
          <summary>Raw A2UI for this widget</summary>
          <h5>Blueprint (updateComponents)</h5>
          <pre>{JSON.stringify(info.parts, null, 2)}</pre>
          <h5>Data (updateDataModel)</h5>
          <pre>{JSON.stringify(info.data, null, 2)}</pre>
        </details>
      )}
    </div>
  );
}

/** The inputs a component accepts, read from its real schema in the catalog. */
function inputsOf(name: string): {prop: string; role: string}[] {
  const schema = bankingCatalog.components.get(name)?.schema as {shape?: Record<string, unknown>} | undefined;
  return Object.keys(schema?.shape ?? {}).map(prop => ({
    prop,
    role: /^on[A-Z]/.test(prop) ? 'button → sends an action to the server' : prop === 'children' ? 'slots that hold other library components' : 'data slot',
  }));
}

const HOW_STEPS: {title: string; plain: string; technical: string}[] = [
  {
    title: 'The customer asks',
    plain: 'in plain words.',
    technical:
      'The browser sends only the text to our agent server (POST /api/chat). No screen, layout or component name goes up.',
  },
  {
    title: 'The AI picks a component',
    plain: 'from our library and fills in the data. It sends a short A2UI message, not a screen.',
    technical:
      'Our server calls the LLM with the conversation and a list of tools (show_accounts, show_transactions, show_spending, start_transfer). The model answers with either a tool call or plain text. A tool call makes our code fetch the bank data and attach the fixed template for that component. The result is three small A2UI messages: createSurface, updateComponents (the blueprint) and updateDataModel (the data).',
  },
  {
    title: 'The app draws it',
    plain: 'using our own design. Same component, same look, every time.',
    technical:
      'The A2UI renderer in the browser checks each message against our catalog in strict mode, then hands the data to our React component. Buttons inside the widget send A2UI action events straight to our flow logic; the LLM is not involved in those.',
  },
];

const STYLE_TOKENS: {token: string; what: string}[] = [
  {token: '--accent', what: 'Buttons, links, chevrons'},
  {token: '--soft', what: 'Tinted panels'},
  {token: '--surface', what: 'Card background'},
  {token: '--border-strong', what: 'Outlines'},
  {token: '--text', what: 'Text'},
];

type Skin = 'auto' | 'default' | 'mobile';

/**
 * Style is a layer of its own. Blocks hold structure; a style is a set of named
 * values the blocks read. Switching the set restyles every widget, with no
 * change to any component, template or A2UI message.
 */
function StyleDemo() {
  const [skin, setSkin] = useState<Skin>('auto');
  useEffect(() => {
    if (skin === 'auto') delete document.documentElement.dataset.skin;
    else document.documentElement.dataset.skin = skin;
    return () => {
      delete document.documentElement.dataset.skin;
    };
  }, [skin]);

  const options: {id: Skin; label: string; note: string}[] = [
    {id: 'auto', label: 'As designed', note: 'The transfer flow uses the Mobile banking style; everything else uses the House style.'},
    {id: 'default', label: 'House style everywhere', note: 'Monochrome, square-ish, compact. The transfer flow changes; nothing else does.'},
    {id: 'mobile', label: 'Mobile banking everywhere', note: 'Bright accent, rounder cards, tall pill buttons, on every widget in the chat.'},
  ];

  return (
    <div className="style-demo">
      <div className="style-sets">
        <div className="style-set">
          <b>House style</b>
          <div>
            {STYLE_TOKENS.map(t => (
              <i key={t.token} title={`${t.token}: ${t.what}`} style={{background: `var(${t.token})`}} />
            ))}
          </div>
        </div>
        <div className="style-set style-set-mobile">
          <b>Mobile banking</b>
          <div>
            {STYLE_TOKENS.map(t => (
              <i key={t.token} title={`${t.token}: ${t.what}`} style={{background: `var(${t.token})`}} />
            ))}
          </div>
        </div>
      </div>
      <div className="style-switch" role="radiogroup" aria-label="Which style to apply">
        {options.map(o => (
          <button key={o.id} type="button" role="radio" aria-checked={skin === o.id} className="block-chip" onClick={() => setSkin(o.id)}>
            {o.label}
          </button>
        ))}
      </div>
      <p className="explain-sub style-note">{options.find(o => o.id === skin)!.note}</p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Side panel: how it works + the component library with live reuse counts
// ---------------------------------------------------------------------------

export function LibraryPanel({state, onOpenLive}: {state: ExplainState; onOpenLive: () => void}) {
  const {usage, surfaces} = state;
  const totalDraws = Object.entries(usage).reduce((n, [k, v]) => (k === 'Composed' ? n : n + v), 0);
  const distinct = Object.keys(usage).filter(k => k !== 'Composed').length;

  return (
    <aside className="explain" aria-label="How the widgets are built">
      <h2>How a widget is made</h2>
      <ol className="steps">
        {HOW_STEPS.map(step => (
          <li key={step.title}>
            <details>
              <summary>
                <b>{step.title}</b>
                <span>{step.plain}</span>
              </summary>
              <p>{step.technical}</p>
            </details>
          </li>
        ))}
      </ol>
      <button type="button" className="link-btn" onClick={onOpenLive}>
        Watch these steps happen live →
      </button>

      <div className="equation" aria-label="Blueprint plus data equals widget">
        <span className="eq eq-fixed">Blueprint</span>
        <i>+</i>
        <span className="eq eq-data">Data</span>
        <i>=</i>
        <span className="eq">Widget</span>
      </div>

      <div className="layers" aria-label="Four layers, each built from the one before">
        <span>Style</span>
        <i>+</i>
        <span className="l-block">Building blocks</span>
        <i>→</i>
        <span className="l-comp">Components</span>
        <i>→</i>
        <span className="l-comp">Composites</span>
        <i>→</i>
        <span>Widgets in chat</span>
      </div>

      <h2>
        Component library <em>built once</em>
      </h2>
      <p className="explain-sub">
        {totalDraws === 0
          ? 'Start chatting. Each time a component is drawn, its counter goes up.'
          : `${totalDraws} widget${totalDraws === 1 ? '' : 's'} drawn so far from ${distinct} component${distinct === 1 ? '' : 's'}. Nothing new was designed or coded.`}
      </p>
      <ul className="library">
        {Object.entries(LIBRARY).map(([name, doc]) => {
          const n = usage[name] ?? 0;
          const lastSeen = Object.values(surfaces).find(x => x.component === name);
          return (
            <li key={name} className={n ? 'is-used' : ''}>
              <details>
                <summary>
                  <div>
                    <b>{name}</b>
                    <span>
                      {doc.what}
                      {doc.flow ? ` ${doc.flow}.` : ''}
                    </span>
                  </div>
                  <span className="count" aria-label={`drawn ${n} times`}>
                    {n}×
                  </span>
                </summary>
                <dl className="spec">
                  <dt>Shown when</dt>
                  <dd>{doc.trigger}</dd>
                  {doc.contains && (
                    <>
                      <dt>Holds these library components</dt>
                      <dd>{doc.contains.join(', ')}. Each is the same component that also appears on its own.</dd>
                    </>
                  )}
                  <dt>Inputs it accepts</dt>
                  <dd>
                    <ul>
                      {inputsOf(name).map(i => (
                        <li key={i.prop}>
                          <code>{i.prop}</code> {i.role}
                        </li>
                      ))}
                    </ul>
                  </dd>
                  <dt>Where it lives</dt>
                  <dd>
                    Look and behaviour: <code>src/a2ui/catalog.tsx</code>. Blueprint: <code>server/templates.ts</code>.
                  </dd>
                  <dt>Blueprint as last sent</dt>
                  <dd>
                    {lastSeen ? (
                      <pre>{JSON.stringify(lastSeen.blueprint, null, 2)}</pre>
                    ) : (
                      'Not drawn yet in this conversation.'
                    )}
                  </dd>
                </dl>
              </details>
            </li>
          );
        })}
      </ul>

      <h2>
        Building blocks <em>the small parts inside them</em>
      </h2>
      <p className="explain-sub">
        The {Object.keys(LIBRARY).length} components are assembled from {Object.keys(BLOCKS).length} small parts. Each
        part is written once and shared, so a new component is mostly assembly.
      </p>
      <ul className="library blocks">
        {Object.entries(BLOCKS)
          .sort((a, b) => usersOf(b[0]).length - usersOf(a[0]).length)
          .map(([name, what]) => {
            const users = usersOf(name);
            return (
              <li key={name}>
                <details>
                  <summary>
                    <div>
                      <b>{name}</b>
                      <span>{what}</span>
                    </div>
                    <span className="count block-count" aria-label={`used by ${users.length} components`}>
                      {users.length}/{Object.keys(BUILT_FROM).length}
                    </span>
                  </summary>
                  <dl className="spec">
                    <dt>Used inside</dt>
                    <dd>{users.join(', ')}</dd>
                    <dt>Where it lives</dt>
                    <dd>
                      <code>src/a2ui/blocks.tsx</code>, one function. Not offered to the AI.
                    </dd>
                  </dl>
                </details>
              </li>
            );
          })}
      </ul>

      <h2>
        Style <em>a separate layer</em>
      </h2>
      <p className="explain-sub">
        Blocks hold structure only. Colours, corners and sizes come from a short list of named values. A style is a
        different set of values, so the same blocks can look like a different product without touching a component.
      </p>
      <StyleDemo />

      <h2>
        Pictures <em>data picks a key, the app owns the image</em>
      </h2>
      <p className="explain-sub">
        The review step can show a background picture. The server sends a short key chosen by a business rule; the
        app looks it up in its own approved list. No image address ever travels in a message, and an unknown key
        draws nothing.
      </p>
      <ul className="bg-list">
        {Object.entries(BACKGROUNDS).map(([key, bg]) => (
          <li key={key}>
            <img src={bg.src} alt="" loading="lazy" />
            <div>
              <b>{key}</b>
              <span>{bg.label}</span>
            </div>
          </li>
        ))}
      </ul>

      <h2>
        Why this matters
      </h2>
      <ul className="benefits">
        <li>
          <b>Change once, fixed everywhere.</b> A new button style, an accessibility fix or a compliance wording
          change is made in one place and reaches every widget.
        </li>
        <li>
          <b>New features are assembly.</b> A new component reuses the card, rows, amounts and buttons that already
          exist and are already tested.
        </li>
        <li>
          <b>The AI cannot drift.</b> It picks a finished component. It never touches the blocks, so the look and the
          flow stay ours.
        </li>
      </ul>

      <h2>
        Guardrail <em>nothing outside the library</em>
      </h2>
      <ul className="library">
        <li>
          <div>
            <b>Allowlist</b>
            <span>
              The app only knows the {Object.keys(LIBRARY).length} components above. If the AI sends anything else, or
              tries to arrange its own layout, the app refuses to draw it.
            </span>
          </div>
        </li>
      </ul>

      <div className="tryit">
        <b>See reuse in 20 seconds</b>
        <span>
          Ask “Give me an overview”, then “Show my balances”. AccountList appears inside the dashboard and again on
          its own: same component, counter goes to 2×. Click a chip above a widget to outline what it is made of.
        </span>
      </div>
    </aside>
  );
}
