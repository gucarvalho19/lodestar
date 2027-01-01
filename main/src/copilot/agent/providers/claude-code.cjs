'use strict';

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const readline = require('node:readline');
const { CopilotError, isCopilotError } = require('../../errors.cjs');
const { toTranscript, stepsOf, toolNote } = require('../history.cjs');
const { startMcpBridge } = require('./mcp-bridge.cjs');
const { clip } = require('../util.cjs');

const MCP_SERVER = 'lodestar';
const TOOL_PREFIX = `mcp__${MCP_SERVER}__`;
const EFFORTS = new Set(['low', 'medium', 'high', 'xhigh', 'max']);
const MODEL_RE = /^[A-Za-z0-9._[\]-]{1,80}$/;
/** The CLI's words when the provider does not know the model, or the account cannot use it. */
const MODEL_REFUSED = /issue with the selected model|model\b.{0,60}\b(does not exist|not exist|not found)|invalid model/i;

// Runs the Claude Code CLI installed on the player's machine in headless mode
// (-p, stream-json). It works with the player's own Claude login, so no API
// key is needed. Isolation (checked against `claude --help`, v2.1.346):
//   --tools ""                 no built-in tools (no shell, files or web)
//   --strict-mcp-config        only the MCP server given here, none of the user's
//   --mcp-config <file>        the Lodestar tools, over the loopback bridge
//   --allowedTools mcp__lodestar  + --permission-mode dontAsk: anything else is denied
//   --setting-sources ""       user/project/local settings (hooks, plugins,
//                              permissions, output styles) are not loaded
//   --disable-slash-commands   no skills or custom commands
//   --no-session-persistence   nothing is saved under ~/.claude/projects
// (Not --safe-mode: in v2.1.346 it also drops the --mcp-config servers, and
// not --bare: it ignores the player's Claude login.)
//   --system-prompt-file       our prompt replaces Claude Code's
// plus env CLAUDE_CODE_DISABLE_CLAUDE_MDS, CLAUDE_CODE_DISABLE_AUTO_MEMORY and
// CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC, an empty temporary working
// directory, and a check of the init event: if the CLI reports any tool other
// than the Lodestar ones, the run is stopped.
function createClaudeCodeProvider({ resolveCli = defaultResolveCli, serverVersion = '0.0.0' } = {}) {
  // The model the CLI said it used, by configured name ('' = no --model: the CLI's own default). Known only after a
  // run in this session; kept in memory.
  const seenModels = new Map();
  const configuredModel = (cfg) => String(cfg?.claudeCode?.model || '');

  return {
    id: 'claude-code',
    label: 'Claude Code (CLI local)',
    secretName: null,

    async status({ cfg }) {
      const egress =
        'A conversa, o prompt de sistema, as definições e os resultados das ferramentas vão para a Anthropic pela sua conta do Claude Code. O CLI roda sem ferramentas próprias: só as do Lodestar.';
      const cli = resolveCli(cfg.claudeCode.path);
      if (!cli) {
        return {
          ready: false,
          reasonCode: 'CLI_NOT_FOUND',
          reason: 'Não encontrei o Claude Code (claude) nesta máquina. Instale-o ou informe o caminho do executável.',
          egress,
        };
      }
      if (cli.unsupported) return { ready: false, reasonCode: 'CLI_UNSUPPORTED', reason: cli.unsupported, egress, details: { path: cli.command } };
      // A name the CLI would not get (it was silently dropped before, and the CLI's default answered instead).
      const wanted = configuredModel(cfg);
      if (wanted && !MODEL_RE.test(wanted)) {
        return { ready: false, reasonCode: 'BAD_MODEL', reason: 'Nome de modelo inválido para o Claude Code: use um apelido (haiku, sonnet, opus) ou o id do modelo, ou deixe vazio para o padrão do CLI.', model: wanted, egress, details: { path: cli.command } };
      }
      return { ready: true, model: cfg.claudeCode.model || 'padrão do Claude Code', egress, details: { path: cli.command } };
    },

    /** No model set = the CLI's own default (no --model): its name is known only after the CLI ran once. */
    modelInfo({ cfg }) {
      const configured = configuredModel(cfg);
      return { configured, effective: seenModels.get(configured) || configured || null, source: configured ? 'settings' : 'cli-default' };
    },

    async run(req) {
      const { selection, userText, limits, recorder, signal, log } = req;
      const prompt = [toTranscript(selection, limits), userText].filter(Boolean).join('\n\n');
      const first = await runCli(req, { tools: true, prompt });
      if (first.stopReason !== 'step_limit') return first;
      // Stopped for insisting after the limit: one more pass without tools writes the conclusion from what this turn
      // already found. Same signal (cancel, turn timeout) and the same isolation.
      const last = recorder.parts[recorder.parts.length - 1];
      if (last?.type === 'text' && last.text.trim()) recorder.appendText('\n\n');
      try {
        const fin = await runCli(req, { tools: false, prompt: `${prompt}\n\n${finalPassText(recorder, limits)}` });
        return { model: first.model || fin.model, usage: fin.usage, stopReason: 'step_limit' };
      } catch (err) {
        if (signal?.aborted) throw err;
        log?.warn?.(`[copilot] claude-code: a resposta final sem ferramentas falhou (${err?.code || err?.message})`);
        recorder.appendText('[Parei aqui: acabaram as chamadas de ferramenta desta resposta e a conclusão não saiu. Peça para eu continuar nesta mesma conversa.]');
        return { model: first.model, usage: null, stopReason: 'step_limit' };
      }
    },

    async test(req) {
      const r = await runCli(req, { tools: false, record: false, prompt: 'Reply with exactly: OK' });
      return { model: r.model, text: clip(r.resultText || '', 200) };
    },
  };

  async function runCli(req, { tools, record = true, prompt }) {
    const { cfg, system, gate, recorder, signal, limits, log, redactor } = req;
    const cli = resolveCli(cfg.claudeCode.path);
    if (!cli) throw new CopilotError('CLI_NOT_FOUND', 'Não encontrei o Claude Code (claude) nesta máquina.');
    if (cli.unsupported) throw new CopilotError('CLI_UNSUPPORTED', cli.unsupported);

    const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'lodestar-claude-'));
    const workDir = path.join(tmp, 'work');
    const cfgDir = path.join(tmp, 'cfg');
    await fsp.mkdir(workDir);
    await fsp.mkdir(cfgDir);

    let bridge = null;
    let child = null;
    let killed = false;
    let stoppedForLimit = false;
    let isolationError = null;
    let initInfo = null;
    let result = null;
    const streamedMessages = new Set();
    const startedMessages = new Set(); // model messages the CLI began to stream (message_start), for wrapGate
    let stderrTail = '';
    const killChild = () => {
      if (child && !killed) {
        killed = true;
        killTree(child);
      }
    };

    try {
      const defs = tools ? await gate.list() : [];
      const args = [...(cli.prefixArgs || []), '-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages'];
      args.push('--input-format', 'text', '--tools', '', '--strict-mcp-config');
      args.push('--permission-mode', 'dontAsk', '--setting-sources', '');
      args.push('--disable-slash-commands', '--no-session-persistence');

      const sysFile = path.join(cfgDir, 'system.md');
      await fsp.writeFile(sysFile, system || 'You are a helpful assistant.', 'utf8');
      args.push('--system-prompt-file', sysFile);

      const env = childEnv(process.env);
      if (defs.length) {
        bridge = await startMcpBridge({ gate: wrapGate(gate, () => startedMessages.size, () => {
          log?.warn?.('[copilot] claude-code: o modelo pediu ferramenta depois do aviso de limite; encerrando o CLI');
          stoppedForLimit = true;
          killChild();
        }), serverName: 'lodestar-copilot', serverVersion, log });
        const mcpFile = path.join(cfgDir, 'mcp.json');
        const mcp = {
          mcpServers: {
            [MCP_SERVER]: {
              type: 'http',
              url: bridge.url,
              headers: { Authorization: 'Bearer ${LODESTAR_MCP_TOKEN}' },
              // Tool calls can wait for the player's confirmation; give the
              // server more than the CLI's default 60 s per request.
              timeout: limits.confirmTimeoutMs + limits.toolTimeoutMs + 30_000,
            },
          },
        };
        await fsp.writeFile(mcpFile, JSON.stringify(mcp), 'utf8');
        args.push('--mcp-config', mcpFile, '--allowedTools', `mcp__${MCP_SERVER}`);
        env.LODESTAR_MCP_TOKEN = bridge.token;
        redactor?.add(bridge.token);
      }

      const model = String(cfg.claudeCode.model || '');
      if (model && !MODEL_RE.test(model)) throw new CopilotError('BAD_MODEL', 'Nome de modelo inválido para o Claude Code.');
      if (model) args.push('--model', model);
      const effort = String(cfg.claudeCode.effort || '');
      if (EFFORTS.has(effort)) args.push('--effort', effort);

      child = spawn(cli.command, args, { cwd: workDir, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
      const onAbort = () => killChild();
      signal?.addEventListener('abort', onAbort, { once: true });

      const exited = new Promise((resolve) => {
        child.once('error', (err) => resolve({ code: null, error: err }));
        child.once('close', (code, sig) => resolve({ code, signal: sig }));
      });
      child.stdin.on('error', () => {});
      child.stdin.end(prompt, 'utf8');
      child.stderr.setEncoding('utf8');
      child.stderr.on('data', (d) => {
        stderrTail = (stderrTail + d).slice(-4000);
      });

      const rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
      // Text of assistant messages that were not streamed, waiting for the next line of the CLI.
      let held = [];
      const flushHeld = () => {
        for (const t of held) recorder.appendText(t);
        held = [];
      };
      const norm = (t) => String(t ?? '').replace(/\s+/g, ' ').trim();
      for await (const line of rl) {
        if (!line.trim()) continue;
        let ev;
        try {
          ev = JSON.parse(line);
        } catch {
          continue;
        }
        if (ev.type !== 'result') flushHeld();
        if (ev.type === 'system' && ev.subtype === 'init') {
          initInfo = ev;
          const foreign = (ev.tools || []).filter((t) => !String(t).startsWith(TOOL_PREFIX));
          if (foreign.length) {
            isolationError = `o CLI carregou ferramentas fora do Lodestar: ${foreign.slice(0, 5).join(', ')}`;
            killChild();
            break;
          }
          const server = (ev.mcp_servers || []).find((s) => s.name === MCP_SERVER);
          if (defs.length && server && server.status === 'failed') {
            isolationError = 'o CLI não conseguiu ligar às ferramentas do Lodestar (MCP)';
            killChild();
            break;
          }
          if (typeof ev.model === 'string' && ev.model) seenModels.set(configuredModel(cfg), ev.model);
          log?.info?.(`[copilot] claude-code: modelo ${ev.model}, ferramentas ${(ev.tools || []).length}, mcp ${server ? server.status : 'nenhum'}`);
          continue;
        }
        if (ev.parent_tool_use_id) continue; // subagent traffic (not expected: no Agent tool)
        if (ev.type === 'stream_event') {
          const e = ev.event || {};
          if (e.type === 'message_start') startedMessages.add(e.message?.id || startedMessages.size);
          if (e.type === 'content_block_delta' && e.delta?.type === 'text_delta' && e.delta.text) {
            if (ev.api_message_id) streamedMessages.add(ev.api_message_id);
            if (record) recorder.appendText(e.delta.text);
          }
          continue;
        }
        if (ev.type === 'result') {
          result = ev;
          // The CLI says an API error twice: as an assistant message and as the error result. Once is enough.
          const said = norm(ev.result);
          if (ev.is_error && said) held = held.filter((t) => norm(t) !== said);
          flushHeld();
          continue;
        }
        if (ev.type === 'assistant') {
          const id = ev.message?.id;
          if (record && id && !streamedMessages.has(id)) {
            // Not streamed: kept until the next line, which tells whether it is the text of an error result.
            for (const b of ev.message?.content || []) if (b.type === 'text' && b.text) held.push(b.text);
            streamedMessages.add(id);
          }
          continue;
        }
        if (ev.type === 'system' && ev.subtype === 'api_retry') {
          log?.warn?.(`[copilot] claude-code: repetindo chamada (${ev.error || ev.error_status}, tentativa ${ev.attempt})`);
        }
      }

      flushHeld();
      const exit = await exited;
      signal?.removeEventListener('abort', onAbort);

      if (signal?.aborted) throw new CopilotError('CANCELLED', 'Cancelado.');
      if (isolationError) throw new CopilotError('ISOLATION_FAILED', `Parei o Claude Code: ${isolationError}.`, { detail: isolationError });
      if (exit.error) {
        throw new CopilotError('CLI_FAILED', `Não consegui iniciar o Claude Code: ${redactor.redact(clip(exit.error.message, 300))}`, { detail: redactor.redact(clip(exit.error.message, 300)) });
      }
      if (stoppedForLimit) return { model: initInfo?.model || model || null, usage: null, stopReason: 'step_limit' };
      if (!result) {
        const detail = redactor.redact(clip(stderrTail.trim() || `código de saída ${exit.code}`, 400));
        throw new CopilotError('CLI_FAILED', `O Claude Code terminou sem resposta: ${detail}`, { detail });
      }
      if (result.is_error) {
        const text = redactor.redact(clip(String(result.result || result.subtype || 'erro'), 400));
        const status = result.api_error_status;
        const code = status === 401 || status === 403 || /login|auth/i.test(text) ? 'AUTH_FAILED' : status === 429 ? 'RATE_LIMITED' : 'PROVIDER_ERROR';
        if (code === 'PROVIDER_ERROR' && MODEL_REFUSED.test(text)) {
          // "Run --model to pick a different model" is advice for a terminal: in the app the model is a setting.
          const detail = text.replace(/\s*Run --model\b[^.]*\.?/i, '').trim();
          throw new CopilotError(code, `O Claude Code não aceitou o modelo escolhido. Troque o modelo nas configurações do Copiloto. Detalhe: ${detail}`, { reason: 'MODEL_UNAVAILABLE', detail });
        }
        throw new CopilotError(code, `O Claude Code respondeu com erro: ${text}`, { detail: text });
      }
      if (record && !recorder.text().trim() && typeof result.result === 'string' && result.result) recorder.appendText(result.result);

      const u = result.usage || {};
      return {
        model: initInfo?.model || model || null,
        usage: {
          input_tokens: u.input_tokens || 0,
          output_tokens: u.output_tokens || 0,
          cache_read_input_tokens: u.cache_read_input_tokens || 0,
          cache_creation_input_tokens: u.cache_creation_input_tokens || 0,
          ...(Number.isFinite(result.total_cost_usd) ? { cost_usd_estimate: result.total_cost_usd } : {}),
        },
        stopReason: result.stop_reason || result.subtype || 'end_turn',
        resultText: result.result,
      };
    } catch (err) {
      killChild();
      if (isCopilotError(err)) throw err;
      if (signal?.aborted) throw new CopilotError('CANCELLED', 'Cancelado.');
      throw new CopilotError('CLI_FAILED', redactor.redact(clip(err?.message || String(err), 400)), { detail: redactor.redact(clip(err?.message || String(err), 400)) });
    } finally {
      if (bridge) {
        await bridge.close().catch(() => {});
        redactor?.remove?.(bridge.token);
      }
      await removeDir(tmp);
    }
  }
}

// Hard stop for a model that asks for a tool after it read the gate's STEP_LIMIT. The CLI (checked with v2.1.358)
// runs the calls of one model message one after another and prints the next message's message_start only after the
// last result, so a refused call in a model message that started after the first refusal comes from a model that saw
// the limit. A batch that crosses the limit in one message, however large, never stops the CLI.
function wrapGate(gate, startedMessages, onRunaway) {
  let warnedIn = null;
  return {
    list: () => gate.list(),
    async call(name, args, opts) {
      const seen = startedMessages();
      const r = await gate.call(name, args, opts);
      if (gate.limitReached) {
        if (warnedIn === null) warnedIn = seen;
        else if (seen > warnedIn) onRunaway();
      }
      return r;
    },
  };
}

// What the last pass reads after the player's message: what this turn did, then the request to conclude.
function finalPassText(recorder, limits) {
  const lines = [];
  for (const step of stepsOf({ parts: recorder.parts })) {
    if (step.text.trim()) lines.push(step.text.trim());
    for (const call of step.calls) lines.push(toolNote(call, limits));
  }
  return [
    '<work_so_far>',
    'What you already did for this message, in order (long tool results are cut):',
    ...(lines.length ? lines : ['(nothing yet)']),
    '</work_so_far>',
    '',
    `You reached the limit of ${limits.maxToolSteps} tool calls for this answer, and no tools are available now. Answer the player's message above from what you found: give the conclusion the results support, say clearly what is still missing or was not tested, and say that the player can ask you to continue in this same conversation.`,
  ].join('\n');
}

// The CLI must not think it runs inside another Claude Code session (this
// happens in development, when the app is started from a Claude Code shell).
function childEnv(base) {
  const env = {};
  for (const [k, v] of Object.entries(base)) {
    if (k === 'CLAUDECODE' || k.startsWith('CLAUDE_CODE_') || k === 'CLAUDE_PID' || k === 'CLAUDE_EFFORT' || k === 'CLAUDE_AGENT_SDK_VERSION' || k === 'CLAUDE_PLUGIN_DATA') continue;
    if (k === 'LODESTAR_MCP_TOKEN' || k === 'ELECTRON_RUN_AS_NODE') continue;
    env[k] = v;
  }
  // Keep where the CLI keeps its login when the player set it.
  if (base.CLAUDE_CODE_OAUTH_TOKEN) env.CLAUDE_CODE_OAUTH_TOKEN = base.CLAUDE_CODE_OAUTH_TOKEN;
  if (base.CLAUDE_CODE_USE_BEDROCK) env.CLAUDE_CODE_USE_BEDROCK = base.CLAUDE_CODE_USE_BEDROCK;
  if (base.CLAUDE_CODE_USE_VERTEX) env.CLAUDE_CODE_USE_VERTEX = base.CLAUDE_CODE_USE_VERTEX;
  env.CLAUDE_CODE_DISABLE_CLAUDE_MDS = '1';
  env.CLAUDE_CODE_DISABLE_AUTO_MEMORY = '1';
  env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC = '1';
  env.CLAUDE_CODE_DISABLE_BACKGROUND_TASKS = '1';
  env.CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS = '0';
  env.CLAUDE_CODE_DISABLE_TERMINAL_TITLE = '1';
  return env;
}

function killTree(child) {
  if (!child || child.exitCode !== null) return;
  if (process.platform === 'win32' && child.pid) {
    try {
      const k = spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
      k.on('error', () => child.kill());
    } catch {
      child.kill();
    }
    return;
  }
  child.kill('SIGTERM');
  setTimeout(() => {
    if (child.exitCode === null) child.kill('SIGKILL');
  }, 2000).unref();
}

async function removeDir(dir) {
  for (let i = 0; i < 5; i++) {
    try {
      await fsp.rm(dir, { recursive: true, force: true });
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 200 * (i + 1)));
    }
  }
}

// Finds the CLI. Windows: an explicit path, claude.exe on PATH, or
// ~/.local/bin/claude.exe (the native installer's location). npm's
// claude.cmd shim is not used: it needs a shell.
function defaultResolveCli(explicitPath) {
  const isWin = process.platform === 'win32';
  const candidates = [];
  if (explicitPath) candidates.push(explicitPath);
  const exe = isWin ? 'claude.exe' : 'claude';
  for (const dir of String(process.env.PATH || '').split(path.delimiter)) {
    if (dir) candidates.push(path.join(dir.replace(/^"|"$/g, ''), exe));
  }
  const home = os.homedir();
  candidates.push(path.join(home, '.local', 'bin', exe));
  if (!isWin) candidates.push(path.join(home, '.claude', 'local', 'claude'));

  for (const c of candidates) {
    try {
      if (fs.statSync(c).isFile()) {
        if (isWin && /\.(cmd|bat|ps1)$/i.test(c)) {
          return { command: c, unsupported: 'Esse caminho é um atalho de script (.cmd); aponte para o claude.exe.' };
        }
        return { command: c, prefixArgs: [] };
      }
    } catch {
      /* not there */
    }
  }
  return null;
}

module.exports = { createClaudeCodeProvider, defaultResolveCli, childEnv, MCP_SERVER };
