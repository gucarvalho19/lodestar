// Typed access to window.exilado (main/src/preload.cjs). The types come from ipc/ at the repo root: never copy them.
// Without Electron (plain browser, `npm run ui:dev`) the simulated bridge in ./bridge-mock.ts answers instead.
import type { Args, CopilotApi, ErrorDetails } from '@ipc/copilot';
import type { ExiladoBridge } from '@ipc/types';
import { createMockBridge } from './bridge-mock';

export type { Args, EventData, Status, ToolResultInfo } from '@ipc/copilot';
export type { ExiladoBridge } from '@ipc/types';

declare global {
  interface Window {
    exilado?: ExiladoBridge;
  }
}

/** The bridge is simulated: no Electron, or `?mock` in the address while developing. */
export const isMockBridge: boolean =
  !window.exilado || (import.meta.env.DEV && new URLSearchParams(location.search).has('mock'));

export const bridge: ExiladoBridge = isMockBridge ? createMockBridge() : window.exilado!;

/** The Build Lab half of the bridge. Missing only in a broken preload: fail loudly. */
export function copilot(): NonNullable<ExiladoBridge['copilot']> {
  if (!bridge.copilot) throw new Error('window.exilado.copilot is missing');
  return bridge.copilot;
}

/** A tool answered `ok: false`. `code` is the backend's (NOT_FOUND, NO_BUILD_LOADED, INVALID, …). */
export class ToolError extends Error {
  readonly code: string;
  readonly tool: string;
  /** The finer reason the backend gave, when it did (`reason: 'ninja-link'` in an `import_build` refusal). */
  readonly details: ErrorDetails | null;
  constructor(tool: string, code: string, message: string, details: ErrorDetails | null = null) {
    super(message);
    this.name = 'ToolError';
    this.code = code;
    this.tool = tool;
    this.details = details;
  }
}

type CallReply = Awaited<ReturnType<CopilotApi['call']>>;

/**
 * Runs one Build Lab tool (the same ones the agent uses; list in docs/copiloto/ferramentas-referencia.md) and
 * returns its `data`, or throws ToolError. The screen never computes numbers: it shows what this returns.
 */
export async function callTool<T>(name: string, args: Args = {}): Promise<T> {
  const reply: CallReply = await copilot().call(name, args);
  if (!reply.ok) throw new ToolError(name, reply.code, reply.error, reply.details ?? null);
  return reply.data as T;
}
