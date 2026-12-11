# Lodestar

App de apoio a **Path of Exile 2** para Windows, em português (inglês também disponível): guia e cronômetro da campanha,
HUD e overlays por cima do jogo, price check, economia, regex de busca, crafting, builds e comparador do Path of Building 2,
filtro de itens e guias.

O Lodestar é um **fork do [Guia do Exilado](https://github.com/zahduk/guia-do-exilado)** (MIT), de Zahduk, a partir da
v0.8.0 (`42e2ca2`), sincronizado com a v0.8.4. O upstream reescreveu o histórico em 2026-12; um commit de ponte liga
as duas linhas, e o remoto `upstream` continua apontando para ele. O plano é
estendê-lo com o que falta em relação ao PoE2 MultiTool, sem copiar código ou dados do MultiTool (ver `CLAUDE.md`).

Status: em desenvolvimento. Ainda não há release do Lodestar.

## Documentação do projeto
- [docs/README.md](docs/README.md): índice
- [docs/decisoes.md](docs/decisoes.md): decisões tomadas e pendentes
- [docs/referencias/guia-do-exilado.md](docs/referencias/guia-do-exilado.md): avaliação do Guia do Exilado (base do fork)
- [docs/pesquisa/](docs/pesquisa/): pesquisa das APIs oficiais da GGG para PoE2
- Segurança, privacidade e regras da GGG (herdados do Guia do Exilado): [docs/SEGURANCA.md](docs/SEGURANCA.md),
  [docs/PRIVACIDADE.md](docs/PRIVACIDADE.md), [docs/POLITICAS_GGG.md](docs/POLITICAS_GGG.md)

## Para desenvolvedores
Requisitos: Windows e Node.js >= 24.15 (ou 22.22.3), exigência do Angular CLI.

    npm ci
    npm run dev     # gera o conteúdo, sobe o Angular na porta 4300 e abre o Electron
    npm run build   # build da interface em dist/lodestar/browser
    npm run dist    # instalador e portátil em release/

O `npm run dist` gera `release/Lodestar-<versão>-instalador.exe` e `release/Lodestar-<versão>-portatil.exe`.
`scripts/publish-release.ps1 -Tag v<versão> -NotesFile <notas.md>` publica esses dois arquivos numa release deste
repositório; o atualizador do app só aceita esses nomes.
Testes: `npm run test:<nome>` (lista completa em `package.json`), `npm run check:ipc` e `npm run check:i18n`.

## Créditos
- [Guia do Exilado](https://github.com/zahduk/guia-do-exilado), de Zahduk: base do fork (código, guias e identidade
  visual herdados).
- Demais projetos e licenças de terceiros: [NOTICE.md](NOTICE.md).

## Licença
MIT ([LICENSE](LICENSE)), herdada do Guia do Exilado; o aviso de copyright original foi mantido e o do Lodestar,
acrescentado.

This product isn't affiliated with or endorsed by Grinding Gear Games in any way. Path of Exile é marca registrada da
Grinding Gear Games.

## English summary
Lodestar is a Windows companion app for **Path of Exile 2**, Portuguese first (English available): campaign guide and
timer, HUD and overlays on top of the game, price check, economy, search regex, crafting, builds and a Path of Building 2
comparator, loot filter and guides. It is a fork of [Guia do Exilado](https://github.com/zahduk/guia-do-exilado) (MIT)
by Zahduk, starting from v0.8.0. Development: `npm ci`, then `npm run dev`; `npm run dist` builds the installer and the
portable app in `release/`. License: MIT, see [LICENSE](LICENSE) and [NOTICE.md](NOTICE.md).
