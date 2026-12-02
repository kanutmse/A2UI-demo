import {useCallback, useEffect, useRef, useState} from 'react';
import {MessageProcessor, STRICT_VALIDATION, type ActionPayload} from '@a2ui/web_core';
import {A2uiSurface, type ReactCatalogComponent} from '@a2ui/react';
import {bankingCatalog} from './a2ui/catalog';
import {BACKGROUNDS} from './a2ui/backgrounds';
import {LibraryPanel, WidgetXray, emptyExplainState, trackMessages} from './Explain';
import {LivePanel, type LiveRun, type LiveStep} from './Live';

type ThreadItem =
  | {id: number; kind: 'text'; role: 'user' | 'agent'; text: string}
  | {id: number; kind: 'surface'; surfaceId: string};

interface AgentReply {
  text?: string;
  a2ui: Record<string, unknown>[];
  suggestions?: string[];
  via?: 'llm' | 'rules';
  llmError?: string;
}

interface LogEntry {
  id: number;
  direction: 'agent → renderer' | 'renderer → agent';
  payload: unknown;
}

type Theme = 'light' | 'dark';

/** Pause between steps while the Live panel is open. */
const STEP_PAUSE_MS = 550;

const sessionId = crypto.randomUUID();
// Starts from the clock so ids stay unique if this module is hot-reloaded mid-conversation.
let seq = Date.now();

const STARTERS: {label: string; icon: keyof typeof ICONS}[] = [
  {label: 'Show my balances', icon: 'wallet'},
  {label: 'Transfer $250 to Sarah', icon: 'send'},
  {label: 'Give me an overview', icon: 'list'},
  {label: 'Where did my money go?', icon: 'chart'},
];

const ICONS = {
  wallet: 'M3 7a2 2 0 0 1 2-2h13v4M3 7v10a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1H5a2 2 0 0 1-2-2Zm13 7h.01',
  send: 'M21 3 10 14M21 3l-7 18-4-7-7-4 18-7Z',
  list: 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01',
  chart: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
  up: 'M12 19V5M6 11l6-6 6 6',
  code: 'm8 8-4 4 4 4M16 8l4 4-4 4M13.5 5l-3 14',
  layers: 'm12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5',
  pulse: 'M3 12h4l3-8 4 16 3-8h4',
  moon: 'M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z',
  sun: 'M12 4V2M12 22v-2M4 12H2M22 12h-2M5.6 5.6 4.2 4.2M19.8 19.8l-1.4-1.4M5.6 18.4l-1.4 1.4M19.8 4.2l-1.4 1.4M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z',
};

function Icon({name, size = 16}: {name: keyof typeof ICONS; size?: number}) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={ICONS[name]} />
    </svg>
  );
}

function initialTheme(): Theme {
  try {
    const saved = localStorage.getItem('theme');
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    /* storage unavailable */
  }
  return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

/** Reads the style the browser actually applied to a widget: which style set, its values, any picture. */
function measureStyle(surfaceId: string) {
  const widget = document.querySelector<HTMLElement>(`[data-surface="${CSS.escape(surfaceId)}"]`);
  const card = widget?.querySelector<HTMLElement>('[data-component]');
  if (!widget || !card) return undefined;
  const computed = getComputedStyle(card);
  const forced = document.documentElement.dataset.skin;
  const mobile = forced === 'mobile' || (forced !== 'default' && card.classList.contains('skin-mobile'));
  const picture = card.style.getPropertyValue('--bk-bg-image').match(/url\("?([^")]+)"?\)/)?.[1];
  const key = picture && Object.entries(BACKGROUNDS).find(([, bg]) => bg.src === picture)?.[0];
  return {
    component: card.dataset.component,
    style: mobile ? 'Mobile banking' : 'House style',
    values: Object.fromEntries(
      ['--accent', '--on-accent', '--soft', '--surface', '--border-strong', '--text'].map(token => [token, computed.getPropertyValue(token).trim()]),
    ),
    cornerRadius: computed.borderRadius,
    background: picture && key ? {key, image: picture, source: 'approved list in src/a2ui/backgrounds.ts'} : undefined,
    whereItCameFrom: 'src/a2ui/banking.css in the browser. Not present in any A2UI message.',
  };
}

export default function App() {
  const [thread, setThread] = useState<ThreadItem[]>([]);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [log, setLog] = useState<LogEntry[]>([]);
  const [panel, setPanel] = useState<'explain' | 'live' | 'log' | null>(null);
  const [runs, setRuns] = useState<LiveRun[]>([]);
  const [explain, setExplain] = useState(emptyExplainState);
  const showLog = panel === 'log';
  const showExplain = panel === 'explain';
  const showLive = panel === 'live';
  const liveOpen = useRef(false);
  liveOpen.current = showLive;
  const [theme, setTheme] = useState<Theme>(initialTheme);
  const [model, setModel] = useState<string | null | undefined>(undefined);
  // Whether the last chat reply really came from the LLM: unknown until one arrives.
  const [llmStatus, setLlmStatus] = useState<{ok: boolean; error?: string} | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  // Widget interactions arrive here as A2UI actions; the handler is set below.
  const onAction = useRef<(a: ActionPayload) => void>(() => {});
  const [processor] = useState(
    () =>
      new MessageProcessor<ReactCatalogComponent>([bankingCatalog], a => onAction.current(a), {
        // Strict: a component that is not in the banking catalog is rejected, not drawn.
        validationConfig: STRICT_VALIDATION,
        errorHandler: e => console.error('[A2UI]', e),
      }),
  );

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem('theme', theme);
    } catch {
      /* storage unavailable */
    }
  }, [theme]);

  useEffect(() => {
    fetch('/api/config')
      .then(r => r.json())
      .then((c: {model: string | null}) => setModel(c.model))
      .catch(() => setModel(null));
  }, []);

  const addLog = (direction: LogEntry['direction'], payload: unknown) =>
    setLog(l => [...l.slice(-49), {id: ++seq, direction, payload}]);

  const call = useCallback(
    async (path: '/api/chat' | '/api/action', body: Record<string, unknown>, origin: {label: string; title: string; summary: string}) => {
      setBusy(true);

      // One "run" per request in the Live panel; steps are appended as they happen.
      const runId = ++seq;
      const started = performance.now();
      // While the Live panel is open, steps are revealed one at a time with a short
      // pause so the sequence can be followed; otherwise they are recorded instantly.
      let reveal = Promise.resolve();
      const step = (s: Omit<LiveStep, 'id'>) => {
        const id = ++seq;
        reveal = reveal.then(async () => {
          setRuns(rs => rs.map(r => (r.id === runId ? {...r, steps: [...r.steps, {...s, id}]} : r)));
          if (liveOpen.current) await new Promise(resolve => setTimeout(resolve, STEP_PAUSE_MS));
        });
      };
      setRuns(rs => [...rs.slice(-19), {id: runId, label: origin.label, steps: [], done: false}]);
      step({from: 'app', to: 'app', kind: 'input', title: origin.title, summary: origin.summary});
      step({
        from: 'app',
        to: 'server',
        kind: 'http',
        title: `POST ${path}`,
        summary: path === '/api/chat' ? 'Just the message text. No UI is sent up.' : 'An A2UI action event: its name and the bound form values.',
        detail: body,
      });

      try {
        const res = await fetch(path, {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({sessionId, ...body}),
        });
        if (!res.ok || !res.body) throw new Error(`Server responded ${res.status}`);

        // The server streams NDJSON: {type:'step'} lines as it works, then one {type:'reply'}.
        let reply: AgentReply | undefined;
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        for (;;) {
          const {done, value} = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, {stream: true});
          let nl: number;
          while ((nl = buffer.indexOf('\n')) >= 0) {
            const line = buffer.slice(0, nl).trim();
            buffer = buffer.slice(nl + 1);
            if (!line) continue;
            const event = JSON.parse(line) as {type: 'step'; step: Omit<LiveStep, 'id'>} | {type: 'reply'; reply: AgentReply};
            if (event.type === 'step') step(event.step);
            else reply = event.reply;
          }
        }
        if (!reply) throw new Error('Stream ended without a reply');
        if (reply.via) setLlmStatus({ok: reply.via === 'llm', error: reply.llmError});

        // Let the diagram catch up, so the widget appears when the sequence reaches the browser.
        await reveal;

        // Feed the agent's A2UI messages to the renderer, then show any new surfaces in the thread.
        const errors = reply.a2ui.length ? processor.processMessagesWithErrors(reply.a2ui) : [];
        if (reply.a2ui.length) {
          const drawn = trackMessages(emptyExplainState, reply.a2ui);
          const names = Object.values(drawn.surfaces).map(s => s.component);
          step({
            from: 'app',
            to: 'app',
            kind: errors.length ? 'error' : 'validate',
            title: errors.length ? 'A2UI renderer rejected the messages' : 'A2UI renderer validates against our catalog',
            summary: errors.length
              ? errors.map(e => e.error?.message).join(' · ')
              : `${reply.a2ui.length} messages accepted (strict mode: only the ${bankingCatalog.components.size} library components are allowed).`,
            detail: errors.length ? errors : reply.a2ui,
          });
          if (!errors.length) {
            step({
              from: 'app',
              to: 'app',
              kind: 'render',
              title: names.length ? `React draws <${names.join('>, <')}>` : 'React re-renders the widget with new data',
              summary: 'Our own component code and CSS. The data model is bound into its slots.',
            });
          }
        } else if (reply.text) {
          step({from: 'app', to: 'app', kind: 'render', title: 'Show the text in a chat bubble', summary: 'No A2UI in this reply, so no widget.'});
        }
        setExplain(state => trackMessages(state, reply.a2ui));
        reply.a2ui.forEach(m => addLog('agent → renderer', m));

        const items: ThreadItem[] = [];
        if (reply.text) items.push({id: ++seq, kind: 'text', role: 'agent', text: reply.text});
        for (const m of reply.a2ui) {
          const created = m.createSurface as {surfaceId: string} | undefined;
          if (created) items.push({id: ++seq, kind: 'surface', surfaceId: created.surfaceId});
        }
        if (items.length) setThread(t => [...t, ...items]);
        if (reply.suggestions) setSuggestions(reply.suggestions);

        // Styling happens only now, in the browser. Measure what was actually applied.
        const surfaceId = reply.a2ui
          .map(m => (Object.values(m).find(v => v && typeof v === 'object') as {surfaceId?: string} | undefined)?.surfaceId)
          .filter(Boolean)
          .at(-1);
        if (surfaceId && !errors.length) {
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          const applied = measureStyle(surfaceId);
          if (applied) {
            step({
              from: 'app',
              to: 'app',
              kind: 'style',
              title: `browser applies style: ${applied.style}${applied.background ? ` + picture “${applied.background.key}”` : ''}`,
              summary: applied.background
                ? `Colours and shapes come from the app’s style values. The key “${applied.background.key}” is looked up in the app’s approved list → ${applied.background.image}. None of this was in the message.`
                : 'Colours and shapes come from the app’s own style values (CSS). None of this was in the message.',
              detail: applied,
            });
          }
        }
      } catch (err) {
        console.error(err);
        setThread(t => [
          ...t,
          {id: ++seq, kind: 'text', role: 'agent', text: 'Sorry, I couldn’t reach the bank just now. Please try again.'},
        ]);
      } finally {
        await reveal;
        setRuns(rs => rs.map(r => (r.id === runId ? {...r, done: true, totalMs: performance.now() - started} : r)));
        setBusy(false);
      }
    },
    [processor],
  );

  useEffect(() => {
    onAction.current = action => {
      const payload = {name: action.name, surfaceId: action.surfaceId, context: action.context};
      addLog('renderer → agent', {version: '1.0', action: payload});
      void call('/api/action', {action: payload}, {
        label: `button: ${action.name}`,
        title: `Customer presses a button in the widget`,
        summary: `The component fires the A2UI action “${action.name}” on surface ${action.surfaceId}.`,
      });
    };
  }, [call]);

  useEffect(() => {
    endRef.current?.scrollIntoView({behavior: 'smooth', block: 'end'});
  }, [thread, busy]);

  const send = (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || busy) return;
    setDraft('');
    setSuggestions([]);
    setThread(t => [...t, {id: ++seq, kind: 'text', role: 'user', text: trimmed}]);
    void call('/api/chat', {text: trimmed}, {label: `“${trimmed}”`, title: `Customer types “${trimmed}”`, summary: 'Plain language. No menus, no screens to navigate.'});
  };

  const composer = (
    <form
      className="composer"
      onSubmit={e => {
        e.preventDefault();
        send(draft);
      }}
    >
      <textarea
        rows={2}
        value={draft}
        onChange={e => setDraft(e.target.value)}
        onKeyDown={e => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            send(draft);
          }
        }}
        placeholder="Ask about your money, like “send $250 to Sarah”"
        aria-label="Message"
        autoFocus
      />
      <div className="composer-bar">
        <span
          className="composer-meta"
          title={llmStatus?.error ?? 'Who decided which widget to show for the last message'}
        >
          <i className={`dot ${model && llmStatus?.ok ? 'dot-on' : ''} ${model && llmStatus?.error ? 'dot-error' : ''}`} />
          {model === undefined
            ? '…'
            : !model
              ? 'Rule-based router'
              : llmStatus?.error
                ? `${model} unreachable · answered by rule-based fallback`
                : llmStatus?.ok
                  ? model
                  : `${model} · not verified yet`}
        </span>
        <button type="submit" className="send-btn" disabled={busy || !draft.trim()} aria-label="Send message">
          <Icon name="up" />
        </button>
      </div>
    </form>
  );

  const started = thread.length > 0;

  return (
    <div className="app">
      <header className="nav">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            D
          </span>
          <div>
            <strong>Demo Bank</strong>
            <small>Assistant · A2UI</small>
          </div>
        </div>
        <div className="nav-actions">
          <button type="button" className="text-btn" aria-pressed={showExplain} onClick={() => setPanel(p => (p === 'explain' ? null : 'explain'))}>
            <Icon name="layers" />
            Explain
          </button>
          <button type="button" className="text-btn" aria-pressed={showLive} onClick={() => setPanel(p => (p === 'live' ? null : 'live'))}>
            <Icon name="pulse" />
            Live
          </button>
          <button type="button" className="icon-btn" aria-pressed={showLog} aria-label="Toggle A2UI message log" title="Raw A2UI messages" onClick={() => setPanel(p => (p === 'log' ? null : 'log'))}>
            <Icon name="code" />
          </button>
          <button type="button" className="icon-btn" aria-label="Toggle dark mode" title="Theme" onClick={() => setTheme(t => (t === 'dark' ? 'light' : 'dark'))}>
            <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
          </button>
        </div>
      </header>

      <div className={`body ${panel ? 'has-log' : ''} ${showExplain ? 'is-explaining' : ''} ${showLive ? 'is-live' : ''}`}>
        <main className="chat">
          {!started ? (
            <div className="hero">
              <h1>Bank by conversation.</h1>
              <p>
                Ask in plain words. The assistant picks a component,
                <br />
                A2UI describes it, and the app draws it.
              </p>
              <div className="starters">
                {STARTERS.map(s => (
                  <button key={s.label} type="button" disabled={busy} onClick={() => send(s.label)}>
                    <span className="starter-icon">
                      <Icon name={s.icon} />
                    </span>
                    {s.label}
                  </button>
                ))}
              </div>
              {composer}
              <p className="disclaimer">Demo only: fictional accounts, no real money moves.</p>
            </div>
          ) : (
            <>
              <div className="thread" role="log" aria-live="polite">
                <div className="thread-inner">
                  {thread.map(item => {
                    if (item.kind === 'text') {
                      return (
                        <div key={item.id} className={`msg msg-${item.role}`}>
                          {item.text}
                        </div>
                      );
                    }
                    const surface = processor.getSurface(item.surfaceId);
                    return surface ? (
                      <div key={item.id} className="widget" data-surface={item.surfaceId}>
                        {showExplain ? (
                          <WidgetXray info={explain.surfaces[item.surfaceId]} usage={explain.usage}>
                            <A2uiSurface surface={surface} />
                          </WidgetXray>
                        ) : (
                          <A2uiSurface surface={surface} />
                        )}
                      </div>
                    ) : null;
                  })}
                  {busy && (
                    <div className="msg msg-agent typing" aria-label="Assistant is typing">
                      <i />
                      <i />
                      <i />
                    </div>
                  )}
                  <div ref={endRef} />
                </div>
              </div>
              <footer className="dock">
                {suggestions.length > 0 && (
                  <div className="chips">
                    {suggestions.map(s => (
                      <button key={s} type="button" disabled={busy} onClick={() => send(s)}>
                        {s}
                      </button>
                    ))}
                  </div>
                )}
                {composer}
              </footer>
            </>
          )}
        </main>

        {showExplain && <LibraryPanel state={explain} onOpenLive={() => setPanel('live')} />}
        {showLive && <LivePanel runs={runs} onClear={() => setRuns([])} />}
        {showLog && (
          <aside className="log" aria-label="A2UI message log">
            <h2>A2UI wire log</h2>
            {log.length === 0 && <p className="log-empty">Messages between the agent and the renderer will appear here.</p>}
            {log
              .slice()
              .reverse()
              .map(entry => (
                <details key={entry.id} className={entry.direction.startsWith('agent') ? 'in' : 'out'}>
                  <summary>
                    <span>{entry.direction}</span>
                    {Object.keys(entry.payload as object).find(k => k !== 'version')}
                  </summary>
                  <pre>{JSON.stringify(entry.payload, null, 2)}</pre>
                </details>
              ))}
          </aside>
        )}
      </div>
    </div>
  );
}
