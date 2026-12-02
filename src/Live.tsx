// "Live" mode: a sequence diagram of what really happens for each message,
// drawn step by step as the server streams its trace. Two views of the same run:
//
//   Services  — high level, one lane per service: User · Chat service ·
//               Agent service · LLM + bank systems. For a non-technical audience.
//   Technical — every real step with its payload: Browser app · Agent server · LLM.
//
// The Services view is not a separate script: it is derived from the technical
// trace, so it always matches what actually happened.

import {useEffect, useRef, useState} from 'react';

export type Actor = 'app' | 'server' | 'llm';

export interface LiveStep {
  id: number;
  from: string;
  to: string;
  kind: string;
  title: string;
  summary?: string;
  detail?: unknown;
  /** Duration of the step, for waits such as a model call. */
  ms?: number;
}

export interface LiveRun {
  id: number;
  label: string;
  steps: LiveStep[];
  done: boolean;
  totalMs?: number;
}

interface Lane {
  name: string;
  role: string;
}
type Lanes = Record<string, Lane>;

const TECHNICAL: Lanes = {
  app: {name: 'Browser app', role: 'A2UI renderer + our components'},
  server: {name: 'Agent server', role: 'our code: tools + templates'},
  llm: {name: 'LLM', role: 'via Bifrost gateway'},
};

const SERVICES: Lanes = {
  user: {name: 'User', role: 'the app in their browser'},
  chat: {name: 'Chat service', role: 'sessions, replies, fixed flows'},
  agent: {name: 'Agent service', role: 'decides what to show'},
  ext: {name: 'LLM + bank', role: 'model gateway, core systems'},
};

/** Horizontal position (percent) of each lane's lifeline. */
const laneX = (lanes: Lanes): Record<string, number> => {
  const keys = Object.keys(lanes);
  return Object.fromEntries(keys.map((k, i) => [k, ((i + 0.5) / keys.length) * 100]));
};

const KIND_LABEL: Record<string, string> = {
  input: 'Customer',
  http: 'HTTP',
  llm_request: 'LLM request',
  llm_tool_call: 'LLM decision',
  llm_text: 'LLM text',
  tool: 'Tool',
  a2ui: 'A2UI',
  rules: 'Rules',
  flow: 'Flow logic',
  validate: 'Validation',
  render: 'Render',
  rule: 'Business rule',
  style: 'Style',
  error: 'Error',
  // Services view
  send: 'Request',
  handoff: 'Hand-off',
  ask: 'Ask the model',
  decide: 'Decision',
  data: 'Bank data',
  compose: 'Component + data',
  reply: 'Reply',
  draw: 'Draw',
};

/**
 * Collapses a technical trace into service-level steps. In this demo the chat
 * service (HTTP, sessions, flow logic) and the agent service (LLM orchestration,
 * tools, templates) run in one process; they are separate responsibilities and
 * would typically be separate deployables.
 */
function toServiceSteps(run: LiveRun): LiveStep[] {
  const out: LiveStep[] = [];
  let id = 0;
  const add = (s: Omit<LiveStep, 'id'>) => out.push({...s, id: run.id * 1000 + ++id});

  const input = run.steps.find(s => s.kind === 'input');
  const request = run.steps.find(s => s.kind === 'http' && s.from === 'app');
  const isButton = request?.title.includes('/api/action');
  if (input && request) {
    add({
      from: 'user',
      to: 'chat',
      kind: 'send',
      title: isButton ? `Presses a button in the widget (${run.label.replace('button: ', '')})` : `Sends ${run.label}`,
      summary: isButton ? 'One request with the button’s action and the form values.' : 'One request with the message text. Nothing else.',
    });
  }

  const llmCalls = run.steps.filter(s => s.kind === 'llm_request');
  const llmAnswers = run.steps.filter(s => s.kind === 'llm_tool_call' || s.kind === 'llm_text');
  const decision = run.steps.find(s => s.kind === 'llm_tool_call');
  const tools = run.steps.filter(s => s.kind === 'tool');
  const a2ui = run.steps.find(s => s.kind === 'a2ui');
  const failure = run.steps.find(s => s.kind === 'error' && s.from === 'llm');

  if (llmCalls.length) {
    add({
      from: 'chat',
      to: 'agent',
      kind: 'handoff',
      title: 'Hands the message to the agent',
      summary: 'Along with the conversation so far. The chat service does not interpret the text itself.',
    });
    add({
      from: 'agent',
      to: 'ext',
      kind: 'ask',
      title: 'Asks the LLM which component fits',
      summary: `The model gets the message and the list of things it may show. ${llmCalls.length} model call${llmCalls.length === 1 ? '' : 's'} in this turn.`,
    });
    if (failure) {
      add({from: 'ext', to: 'agent', kind: 'error', title: 'The LLM did not answer', summary: failure.summary, ms: failure.ms});
    } else if (llmAnswers.length) {
      const toolName = decision?.title.match(/tool_calls: (\w+)/)?.[1];
      add({
        from: 'ext',
        to: 'agent',
        kind: 'decide',
        title: toolName ? `LLM decides: ${toolName}` : 'LLM decides: answer in plain text',
        summary: toolName
          ? 'A choice from our list plus a few values. The model does not design or send any screen.'
          : 'No widget is needed for this message.',
        ms: llmAnswers.reduce((n, s) => n + (s.ms ?? 0), 0),
      });
    }
    for (const _tool of tools) {
      add({
        from: 'agent',
        to: 'ext',
        kind: 'data',
        title: 'Fetches the data from bank systems',
        summary: 'Our own code does the lookup, with the customer’s permissions. Mocked in this demo.',
      });
    }
  }

  // Fallback or no-LLM path: the chat service routes by rules.
  const rules = run.steps.find(s => s.kind === 'rules');
  if (rules) {
    add({from: 'chat', to: 'chat', kind: 'rules', title: 'Routes by fixed rules instead', summary: rules.summary});
  }

  // Button presses never reach the agent or the LLM.
  const flow = run.steps.find(s => s.kind === 'flow');
  if (flow) {
    add({
      from: 'chat',
      to: 'chat',
      kind: 'flow',
      title: `Runs the fixed flow step (${flow.title.replace('handle ', '')})`,
      summary: 'Validation and money movement are plain code. The agent service and the LLM are not called.',
    });
  }

  const rule = run.steps.find(s => s.kind === 'rule');
  if (rule) {
    add({
      from: 'chat',
      to: 'chat',
      kind: 'rule',
      title: `Business rule picks the picture: ${rule.title.match(/"(.+)"/)?.[1] ?? ''}`,
      summary: 'A rule in our code, based on the transfer. It sends a short key, never an image address.',
    });
  }

  if (a2ui) {
    const fromAgent = llmCalls.length > 0 && !failure;
    add({
      from: fromAgent ? 'agent' : 'chat',
      to: 'chat',
      kind: 'compose',
      title: 'Component + data, as A2UI',
      summary: a2ui.summary,
    });
  } else if (llmAnswers.some(s => s.kind === 'llm_text') && !failure) {
    add({from: 'agent', to: 'chat', kind: 'reply', title: 'Returns the text answer'});
  }

  const response = run.steps.find(s => s.kind === 'http' && s.to === 'app');
  if (response) {
    add({from: 'chat', to: 'user', kind: 'reply', title: 'Sends the reply', summary: `${response.summary}. A short description, not a rendered screen.`});
  }

  const rejected = run.steps.find(s => s.kind === 'error' && s.from === 'app');
  const render = run.steps.find(s => s.kind === 'render');
  if (rejected) {
    add({from: 'user', to: 'user', kind: 'error', title: 'The app refuses to draw it', summary: rejected.summary});
  } else if (render) {
    add({
      from: 'user',
      to: 'user',
      kind: 'draw',
      title: render.title.replace('React draws', 'The app draws'),
      summary: 'Checked against our component library, then drawn with our own design.',
    });
  }
  const style = run.steps.find(s => s.kind === 'style');
  if (style) {
    add({
      from: 'user',
      to: 'user',
      kind: 'style',
      title: style.title.replace('browser applies style', 'The app applies its style'),
      summary: 'Look, colours and pictures are decided here, from the app’s own style and approved image list.',
    });
  }
  return out;
}

function Strip({step, x}: {step: Pick<LiveStep, 'from' | 'to'>; x: Record<string, number>}) {
  const a = x[step.from];
  const b = x[step.to];
  if (a === b) {
    return (
      <span className="seq-strip" aria-hidden="true">
        <i className="seq-self" style={{left: `${a}%`}} />
      </span>
    );
  }
  return (
    <span className="seq-strip" aria-hidden="true">
      <i className={`seq-arrow ${b > a ? 'to-right' : 'to-left'}`} style={{left: `${Math.min(a, b)}%`, width: `${Math.abs(b - a)}%`}} />
    </span>
  );
}

function StepRow({step, n, lanes, x}: {step: LiveStep; n: number; lanes: Lanes; x: Record<string, number>}) {
  const [open, setOpen] = useState(false);
  const self = step.from === step.to;
  const hasDetail = step.detail !== undefined;
  return (
    <li className={`seq-step kind-${step.kind}`}>
      <Strip step={step} x={x} />
      <button type="button" className="seq-card" aria-expanded={open} disabled={!hasDetail} onClick={() => setOpen(o => !o)}>
        <span className="seq-meta">
          <b>{n}</b>
          <span className="seq-kind">{KIND_LABEL[step.kind] ?? step.kind}</span>
          <span className="seq-route">{self ? lanes[step.from].name : `${lanes[step.from].name} → ${lanes[step.to].name}`}</span>
          {step.ms !== undefined && <span className="seq-ms">{step.ms.toLocaleString('en-US')} ms</span>}
        </span>
        <span className="seq-title">{step.title}</span>
        {step.summary && <span className="seq-summary">{step.summary}</span>}
        {hasDetail && <span className="seq-more">{open ? 'Hide payload' : 'Show payload'}</span>}
      </button>
      {open && <pre className="seq-detail">{JSON.stringify(step.detail, null, 2)}</pre>}
    </li>
  );
}

export function LivePanel({runs, onClear}: {runs: LiveRun[]; onClear: () => void}) {
  const [view, setView] = useState<'services' | 'technical'>('services');
  const lanes = view === 'services' ? SERVICES : TECHNICAL;
  const x = laneX(lanes);
  const laneCount = Object.keys(lanes).length;

  const endRef = useRef<HTMLDivElement>(null);
  const stepCount = runs.reduce((n, r) => n + r.steps.length, 0);
  useEffect(() => {
    endRef.current?.scrollIntoView({behavior: 'smooth', block: 'end'});
  }, [stepCount, runs.length, view]);

  // The lifelines run behind every step, one per lane.
  const lifelines = Object.values(x)
    .map(p => `linear-gradient(var(--border-strong), var(--border-strong)) ${p}% 0 / 1px 100% no-repeat content-box`)
    .join(', ');

  return (
    <aside className="live" aria-label="Live sequence of each request">
      <div className="live-head">
        <div className="live-title">
          <h2>Live sequence</h2>
          <div className="seg" role="tablist" aria-label="Level of detail">
            <button type="button" role="tab" aria-selected={view === 'services'} onClick={() => setView('services')}>
              Services
            </button>
            <button type="button" role="tab" aria-selected={view === 'technical'} onClick={() => setView('technical')}>
              Technical
            </button>
          </div>
          {runs.length > 0 && (
            <button type="button" className="link-btn" onClick={onClear}>
              Clear
            </button>
          )}
        </div>
        <p className="live-note">
          {view === 'services'
            ? 'Who talks to whom. In this demo the chat service and the agent service run in one process; they are shown apart because they are separate responsibilities.'
            : 'Every real step, with its payload. Click a step to open it.'}
        </p>
        <div className="lanes" aria-hidden="true">
          {Object.entries(lanes).map(([key, lane]) => (
            <div key={key} style={{left: `${x[key]}%`, width: `${100 / laneCount}%`}}>
              <b>{lane.name}</b>
              <span>{lane.role}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="live-body" style={{background: lifelines}}>
        {runs.length === 0 && (
          <p className="live-empty">
            Send a message or press a button in a widget. Each step appears here as it happens.
          </p>
        )}
        {runs.map((run, i) => {
          const steps = view === 'services' ? toServiceSteps(run) : run.steps;
          const last = steps.at(-1);
          return (
            <section key={run.id} className="run">
              <h3>
                <span>#{i + 1}</span> {run.label}
                {run.totalMs !== undefined && <em>{(run.totalMs / 1000).toFixed(1)} s</em>}
              </h3>
              <ol className="seq">
                {steps.map((s, n) => (
                  <StepRow key={s.id} step={s} n={n + 1} lanes={lanes} x={x} />
                ))}
                {!run.done && last && (
                  <li className="seq-step seq-pending">
                    <span className="seq-strip" aria-hidden="true">
                      <i className="seq-self" style={{left: `${x[last.to]}%`}} />
                    </span>
                    <span className="seq-wait">{lanes[last.to].name} is working…</span>
                  </li>
                )}
              </ol>
            </section>
          );
        })}
        <div ref={endRef} />
      </div>
    </aside>
  );
}
