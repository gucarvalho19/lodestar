// A turn's events as the panel draws them: answer text, runs of tool calls (one compact timeline per run), and the
// turn error. Live turns interleave text and calls; a conversation read back from disk has its calls first and the
// whole text in `done` (copilot-ipc.cjs `history`): both come out right.
import type { EventData, Turn } from '@ipc/copilot';
import type { ToolCall, ToolResult, TurnError } from './summary';

export interface Step {
  call: ToolCall;
  /** The confirm_request of this call (same id), when it asked the player. */
  confirm?: ToolCall;
  result?: ToolResult;
}

export type Segment =
  | { kind: 'text'; text: string }
  | { kind: 'tools'; steps: Step[] }
  | { kind: 'error'; error: TurnError };

export interface TurnView {
  start?: Extract<EventData, { type: 'start' }>;
  segments: Segment[];
  ended: boolean;
}

export function turnView(turn: Turn): TurnView {
  const segments: Segment[] = [];
  let start: TurnView['start'];
  let ended = false;
  let sawText = false;
  const steps = new Map<string, Step>();

  const toolsSegment = (): Extract<Segment, { kind: 'tools' }> => {
    let last = segments.at(-1);
    // Blank text between two calls does not split the timeline.
    if (last?.kind === 'text' && !last.text.trim()) {
      segments.pop();
      last = segments.at(-1);
    }
    if (last?.kind === 'tools') return last;
    const seg = { kind: 'tools' as const, steps: [] as Step[] };
    segments.push(seg);
    return seg;
  };

  for (const e of turn.events) {
    switch (e.type) {
      case 'start':
        start = e;
        break;
      case 'text_delta': {
        sawText = true;
        const last = segments.at(-1);
        if (last?.kind === 'text') last.text += e.text;
        else segments.push({ kind: 'text', text: e.text });
        break;
      }
      case 'tool_call': {
        const step: Step = { call: e };
        steps.set(e.id, step);
        toolsSegment().steps.push(step);
        break;
      }
      case 'confirm_request': {
        const step = steps.get(e.id);
        if (step) step.confirm = e;
        else {
          const fresh: Step = { call: e, confirm: e };
          steps.set(e.id, fresh);
          toolsSegment().steps.push(fresh);
        }
        break;
      }
      case 'tool_result': {
        const step = steps.get(e.id);
        if (step) step.result = e;
        break;
      }
      case 'done':
        ended = true;
        if (!sawText && typeof e.message === 'string' && e.message.trim()) segments.push({ kind: 'text', text: e.message });
        break;
      case 'error':
        ended = true;
        segments.push({ kind: 'error', error: e });
        break;
    }
  }
  return { start, segments, ended };
}
