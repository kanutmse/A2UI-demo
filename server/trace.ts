// A trace is the ordered list of things that really happened while handling one
// request. Steps are streamed to the browser as they occur, which is what the
// "Live" panel draws as a sequence diagram.

export type Actor = 'app' | 'server' | 'llm';

export interface TraceStep {
  from: Actor;
  to: Actor;
  /** Machine-readable type, used for colouring. */
  kind: 'http' | 'llm_request' | 'llm_tool_call' | 'llm_text' | 'tool' | 'a2ui' | 'rules' | 'flow' | 'rule' | 'error';
  title: string;
  summary?: string;
  /** Full payload, shown when the step is clicked. Never include secrets. */
  detail?: unknown;
  /** Duration of this step, when it is a wait (e.g. a model call). */
  ms?: number;
}

export type Emit = (step: TraceStep) => void;

export const noTrace: Emit = () => {};

/** One-line description of a batch of A2UI messages, e.g. "createSurface · updateComponents → TransferForm · updateDataModel /". */
export function describeA2ui(messages: Record<string, unknown>[]): string {
  return messages
    .map(m => {
      if (m.createSurface) return 'createSurface';
      if (m.updateComponents) {
        const {components} = m.updateComponents as {components: {id: string; component: string}[]};
        const root = components.find(c => c.id === 'root') ?? components[0];
        return `updateComponents → ${root?.component}`;
      }
      if (m.updateDataModel) return `updateDataModel ${(m.updateDataModel as {path: string}).path}`;
      return Object.keys(m).find(k => k !== 'version') ?? 'message';
    })
    .join(' · ');
}

/** The component a batch of A2UI messages draws, if any. */
export function componentOf(messages: Record<string, unknown>[]): string | undefined {
  for (const m of messages) {
    const uc = m.updateComponents as {components: {id: string; component: string}[]} | undefined;
    if (uc) return (uc.components.find(c => c.id === 'root') ?? uc.components[0])?.component;
  }
  return undefined;
}
