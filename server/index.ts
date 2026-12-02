import express from 'express';
import {handleAction, handleMessageRules, newSession, type AgentReply, type Session} from './agent.ts';
import {handleMessageLlm, llmConfig, llmEnabled} from './llm.ts';
import {describeA2ui, type Emit, type TraceStep} from './trace.ts';

// Load .env (LLM_BASE_URL, LLM_API_KEY, LLM_MODEL) if present.
try {
  process.loadEnvFile();
} catch {
  /* no .env file — fall back to the rule-based router */
}

const app = express();
app.use(express.json({limit: '100kb'}));

const sessions = new Map<string, Session>();
const sessionFor = (id: unknown): Session => {
  const key = typeof id === 'string' && id ? id : 'default';
  let session = sessions.get(key);
  if (!session) sessions.set(key, (session = newSession()));
  return session;
};

// Which brain is answering — shown in the composer.
app.get('/api/config', (_req, res) => {
  res.json({llm: llmEnabled(), model: llmEnabled() ? llmConfig().model : null, baseUrl: llmEnabled() ? llmConfig().baseUrl : null});
});

// Both endpoints answer with newline-delimited JSON: zero or more
// {type:'step'} lines as work happens, then one {type:'reply'} line.
function openStream(res: express.Response) {
  res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.flushHeaders();
  const started = Date.now();
  const emit: Emit = (step: TraceStep) => res.write(JSON.stringify({type: 'step', step: {...step, at: Date.now() - started}}) + '\n');
  const finish = (reply: AgentReply & {via?: string; llmError?: string}) => {
    emit({
      from: 'server',
      to: 'app',
      kind: 'http',
      title: 'HTTP response',
      summary: [reply.text ? 'text' : null, reply.a2ui.length ? `${reply.a2ui.length} A2UI messages` : null].filter(Boolean).join(' + ') || 'empty',
      detail: reply,
    });
    res.end(JSON.stringify({type: 'reply', reply}) + '\n');
  };
  return {emit, finish};
}

// User typed something.
app.post('/api/chat', async (req, res) => {
  const text = typeof req.body?.text === 'string' ? req.body.text.slice(0, 500) : '';
  const session = sessionFor(req.body?.sessionId);
  const {emit, finish} = openStream(res);

  // Every reply says who produced it (`via`), so a fallback is never silent.
  let llmError: string | undefined;
  if (llmEnabled()) {
    try {
      finish({...(await handleMessageLlm(session, text, emit)), via: 'llm'});
      return;
    } catch (err) {
      // Keep the demo usable if the gateway or model is down — but report it.
      const e = err as Error & {cause?: {code?: string; message?: string}};
      llmError = [e.message, e.cause?.code ?? e.cause?.message].filter(Boolean).join(' — ');
      console.error(`[llm] ${llmConfig().baseUrl}/v1/chat/completions failed, using rule-based router: ${llmError}`);
    }
  }

  const reply = handleMessageRules(session, text);
  emit({
    from: 'server',
    to: 'server',
    kind: 'rules',
    title: 'rule-based router',
    summary: llmError ? 'LLM unavailable, so a keyword match picked the intent instead.' : 'No LLM configured: a keyword match picked the intent.',
  });
  if (reply.a2ui.length) {
    emit({from: 'server', to: 'server', kind: 'a2ui', title: 'build A2UI messages', summary: describeA2ui(reply.a2ui), detail: reply.a2ui});
  }
  finish({...reply, via: 'rules', llmError});
});

// User interacted with an A2UI widget (an A2UI `action` event).
app.post('/api/action', (req, res) => {
  const a = req.body?.action;
  if (!a || typeof a.name !== 'string' || typeof a.surfaceId !== 'string') {
    res.status(400).json({error: 'Invalid action'});
    return;
  }
  const {emit, finish} = openStream(res);
  emit({
    from: 'server',
    to: 'server',
    kind: 'flow',
    title: `handle ${a.name}`,
    summary: 'Fixed flow logic in our code. The LLM is not called for button presses.',
    detail: {action: a},
  });
  const reply = handleAction(sessionFor(req.body?.sessionId), a, emit);
  if (reply.a2ui.length) {
    emit({from: 'server', to: 'server', kind: 'a2ui', title: 'build A2UI messages', summary: describeA2ui(reply.a2ui), detail: reply.a2ui});
  }
  finish(reply);
});

const port = Number(process.env.AGENT_PORT ?? 8787);
app.listen(port, '127.0.0.1', () => {
  console.log(`Banking agent listening on http://127.0.0.1:${port}`);
  const c = llmConfig();
  console.log(llmEnabled() ? `LLM: ${c.model} via ${c.baseUrl}/v1/chat/completions` : 'LLM: not configured (set LLM_API_KEY in .env) — using rule-based router');
});
