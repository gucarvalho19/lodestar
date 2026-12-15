# Índice da documentação

| Pasta/arquivo | Para que serve |
|---|---|
| [decisoes.md](decisoes.md) | Decisões do projeto (aceitas e pendentes), incluindo o updater e a publicação de releases (D7/D8), o modo de gravação só em desenvolvimento (D9), a sincronização com o Guia v0.8.4 após o histórico reescrito (D10), o novo rumo do projeto, copiloto de IA para PoE2 (D11), a bolsa oficial da GGG na aba Economia (D12), o Copiloto usando as builds do Upgrader (D13), os links de site no `import_build` do Copiloto (D14), as notas do jogador, a memória do Copiloto entre conversas (D15), o aviso de PoB2 mais novo do que o conferido e de troca de versão (D16), e as respostas de mecânica por fonte consultada, com a wiki do PoE2 (D17) |
| [POLITICAS_GGG.md](POLITICAS_GGG.md), [SEGURANCA.md](SEGURANCA.md), [PRIVACIDADE.md](PRIVACIDADE.md) | Herdados do Guia do Exilado: postura em relação às regras da GGG, segurança e privacidade |
| [referencias/guia-do-exilado.md](referencias/guia-do-exilado.md) | Avaliação do Guia do Exilado (MIT) e comparação com o MultiTool |
| [pesquisa/apis-oficiais-poe2.md](pesquisa/apis-oficiais-poe2.md) | APIs oficiais da GGG para PoE2: OAuth, endpoints, rate limits, políticas; o que a Currency Exchange devolve na prática (§2, observado em 2026-12-07) |
| [pesquisa/copiloto-due-diligence.md](pesquisa/copiloto-due-diligence.md) | Due diligence do copiloto (2026-12-14): MCPs e servidores que rodam o PoB2, formato `.build`, regras da GGG, fontes de economia e dados, concorrentes, licença do PoB2, riscos e o que o MVP fez com cada um |
| [pesquisa/crafting-custo-de-mercado.md](pesquisa/crafting-custo-de-mercado.md) | Avaliação do crafting com custo de mercado (2026-12-14; a etapa 1 foi implementada depois, D19, e os dois defeitos herdados pendentes estão no fim): o que o simulador herdado cobre, o que falta para custo esperado e "craftar ou comprar", fontes e licenças (não há pesos oficiais de modificador para a 1.0), ferramentas propostas para o Copiloto e plano em etapas |
| [copiloto/como-testar.md](copiloto/como-testar.md) | **Comece aqui para testar o copiloto no app:** passo a passo (PoB2, provedor, importar build, chat, simular item, voz, overlay) e o que foi conferido no app empacotado |
| [copiloto/integracao-ui.md](copiloto/integracao-ui.md) | **Para ligar a interface:** API do `createCopilotHost`, configuração e chaves, builds do Upgrader (§2.1), notas do jogador (§2.2: canais, formatos, limites, erros e o que a tela mostra), eventos do agente, IPC, voz e empacotamento |
| [copiloto/ferramentas-referencia.md](copiloto/ferramentas-referencia.md) | As 54 ferramentas do copiloto com argumentos, forma de `data` e um exemplo real de cada (gerado por `scripts/copilot-tools-doc.mjs`) |
| [copiloto/ferramentas.md](copiloto/ferramentas.md), [copiloto/poc-relatorio.md](copiloto/poc-relatorio.md) | Núcleo do copiloto sobre o PoB2 headless: motor, builds salvas, toolbox, MCP stdio, CLI; paridade com o PoB2, tempos medidos e o que mudou do PoB2 0.25.0 para o 0.26.0 |
| [copiloto/dados.md](copiloto/dados.md) | Conhecimento do jogo (dados do PoB2 com linhas de stat das gemas, guias do app), consulta à poe2wiki.net para mecânicas e mercado (poe.ninja e bolsa oficial): fontes, licenças, cache, limites |
| [copiloto/agente.md](copiloto/agente.md) | Agente: provedores (`claude-code`, `anthropic`, `openai-compatible`), o que sai da máquina, eventos, notas do jogador no contexto, confirmação, erros, chat de terminal |
| [copiloto/voz.md](copiloto/voz.md) | Voz opcional: atalho de falar, transcrição local (faster-whisper) ou na nuvem, fala, instalação do sidecar |

Convenções: documentos em português; cada afirmação técnica deve apontar a fonte (arquivo ou URL).
A especificação do PoE2 MultiTool (engenharia reversa) fica no repositório privado `lodestar-docs`, fora daqui.
Separe sempre **observado**, **inferido** e **desconhecido**.
