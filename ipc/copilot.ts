export type Provider = '' | 'claude-code' | 'anthropic' | 'openai-compatible';
export interface Config {
  enabled: boolean;
  provider: Provider;
  model: string;
  url: string;
  pobPath: string;
  language: 'pt-BR' | 'en';
}
export interface Status {
  config: Config;
  keys: string[];
  models?: Record<string, string>;
  providers?: { id: string; ready: boolean; reasonCode?: string }[];
  mock: boolean;
  error: string;
  tools: string[];
}
export type Args = Record<string, unknown>;
export type EventData =
  | { type: 'start'; provider: string; model: string }
  | { type: 'text_delta'; text: string }
  | {
      type: 'tool_call' | 'confirm_request';
      id: string;
      name: string;
      args: Args;
      summary?: string;
    }
  | {
      type: 'tool_result';
      id: string;
      name: string;
      ok: boolean;
      summary: string;
      durationMs: number;
      data?: unknown;
    }
  | { type: 'done'; message: string; usage?: unknown }
  | { type: 'error'; code: string; message: string };
export interface Turn {
  text: string;
  events: EventData[];
  at: string;
}
export interface CopilotApi {
  status(probe?: boolean): Promise<Status>;
  save(config: Config, key?: string | null): Promise<Status>;
  providers(): Promise<string[]>;
  test(): Promise<{ ok: boolean; error?: string }>;
  call(
    name: string,
    args: Args,
  ): Promise<{ ok: true; data: unknown } | { ok: false; error: string; code: string }>;
  lastItem(): Promise<string>;
  send(conversationId: string, text: string, context: Args): Promise<void>;
  listen(cb: (payload: { conversationId: string; event: EventData }) => void): () => void;
  confirm(id: string, yes: boolean): Promise<void>;
  cancel(id: string): Promise<void>;
  list(): Promise<{ id: string; title: string }[]>;
  get(id: string): Promise<Turn[]>;
  delete(id: string): Promise<void>;
}
