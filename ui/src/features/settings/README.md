# features/settings: configurações, ajuda e notas
Entra aqui: Configurações (`#/configuracoes?s=copilot|pob|sources|jev|interface|version`; o antigo `?focus=provider|pob` também abre a seção certa), Ajuda e sobre (`#/ajuda`, com o aviso da GGG sempre visível no rodapé) e Notas (`#/copilot/notes`).
Textos: `text.ts` desta pasta (chaves `settings.*`; o que já existia nos dicionários antigos, `cp.*`, `cp.fc.*`, `lab.jev.*`, `set.*`, `update.*`, `about.*`, é usado de lá); rotas: `routes.tsx` desta pasta.
Ponte: `copilot.status`, `save`, `test`, `dismissPobChange`, `poe2dbKey`/`poe2dbTest`, `jevSet`/`jevKey`/`jevTest`, `copilot.notes.*`, `pob.validate`/`pickFolder`, `config.get`/`set`, `update.*`, `files.openExternal`. Nenhuma ferramenta (`copilot.call`): por isso não há `mock.ts`; as respostas simuladas são as funções da ponte em `src/lib/bridge-mock.ts`.

| Arquivo | O quê |
|---|---|
| `SettingsPage.tsx` | Moldura, seções, busca (Ctrl+F) sobre todos os blocos, comandos da paleta |
| `AiStep.tsx` | A escolha do provedor de IA em um passo (ligar ou seguir sem IA), usada pelos primeiros passos (`features/onboarding`, D40) |
| `ProviderBlock.tsx`, `PobBlock.tsx`, `SourcesBlocks.tsx`, `OtherBlocks.tsx` | Um bloco por assunto; cada um diz o que sai do computador quando ligado |
| `NotesPage.tsx` | Notas do jogador e da build, com desfazer e o aviso do que o agente mudou |
| `HelpPage.tsx` | Ajuda e sobre |
| `lib.ts`, `shared.tsx` | Funções e componentes comuns da pasta |

Sem provedor e sem PoB2, as Configurações mostram os formulários de sempre e um atalho para os primeiros passos (`#/primeiros-passos`).
Para ver o primeiro uso no navegador: `http://localhost:<porta>/?firstrun#/copilot` (dados simulados separados, sem build nenhuma).
