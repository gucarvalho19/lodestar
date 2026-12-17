// How a canvas screen hands a question to the agent panel without importing it (features/agent owns the chat).
// The screen dispatches AGENT_ASK_EVENT on window; the agent panel listens, sends `text` with `context` through
// copilot.send, and sets `detail.handled = true` synchronously so the screen knows someone took it. Nobody listening
// (agent panel closed or not built yet): the screen copies the question so the player can paste it.

export const AGENT_ASK_EVENT = 'lodestar:agent-ask';

export interface AgentAskDetail {
  text: string;
  /** Goes as the `context` of copilot.send: build id, item text, slot (what the Angular chat sent). */
  context: Record<string, unknown>;
  /** Set to true by the listener that took the question. */
  handled: boolean;
}

/** Returns true when the agent panel took the question. */
export function askAgent(text: string, context: Record<string, unknown> = {}): boolean {
  const detail: AgentAskDetail = { text, context: { mode: 'chat', ...context }, handled: false };
  window.dispatchEvent(new CustomEvent<AgentAskDetail>(AGENT_ASK_EVENT, { detail }));
  return detail.handled;
}
