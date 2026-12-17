import type { ToolResultInfo } from '@ipc/copilot';

/** What a lab tool result points at (ids only); the view reads the data again through the bridge. */
export type LabViewRef = NonNullable<ToolResultInfo['view']>;

export interface LabViewProps {
  view: LabViewRef;
  /** Bumped by the caller when the data behind the view may have changed (a new tool result, a save). */
  revision?: number;
  /** Compact form for the chat column; the lab area uses the full one. */
  compact?: boolean;
  /** The view suggests a message to the agent (e.g. "explain this result"). */
  onAsk?: (text: string) => void;
  /** Open this view in the lab area. */
  onOpen?: (view: LabViewRef) => void;
  /** Something was saved (a branch, a merge): the caller refreshes the build. */
  onChanged?: () => void;
}

/**
 * The one entry point for drawing a lab result (experiment board, comparison, version graph). features/lab owns this
 * file; features/agent only imports it to draw `tool_result.info.view` inside the conversation.
 */
export function LabView({ view }: LabViewProps) {
  return <div className="rounded-md border border-dashed p-3 text-sm text-muted-foreground">{view.type}</div>;
}
