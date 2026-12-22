# features/agent: o chat com o agente
Entra aqui: o painel do agente (`AgentPanel.tsx`, hoje só moldura): conversa, cartões de ferramenta, confirmações, histórico, seletor de modelo e de esforço, e as telas do laboratório abertas a partir de `tool_result.info.view` (desenhadas por `features/lab`).
Teclas da caixa de mensagem (`Composer.tsx`): Enter envia (não faz nada com a caixa vazia, durante uma resposta ou na composição de um IME), Ctrl+Enter ou Shift+Enter quebra a linha (Ctrl+Z desfaz), Esc para a resposta; a dica fica numa linha própria sob o botão.
Textos: `text.ts` desta pasta (chaves `agent.*`); sem rota própria: o painel vive na casca (`src/app/shell/AppShell.tsx`).
Ponte: `copilot.send`, `listen`, `confirm`, `cancel`, `list`, `get`, `delete`, `status`, `effort`, `providers` (`ipc/copilot.ts`, eventos em `EventData`; textos a partir de `code`/`info`, ver `docs/copiloto/integracao-ui.md` §4.1).
