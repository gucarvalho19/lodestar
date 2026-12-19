# Lodestar

Laboratório de builds para **Path of Exile 2** (Windows), em português (inglês também disponível). Você importa uma
build, conversa com um agente e ele testa ideias de verdade: propõe hipóteses, o Path of Building 2 calcula cada uma, e o
resultado volta com o que foi simulado, o que não pôde ser verificado e o que falhou. As builds têm revisões e branches;
nada é sobrescrito.

O app também acompanha a campanha (aba Campanha e um HUD sobre o jogo, `docs/campanha.md`). Ele roda separado do jogo:
não lê memória, não injeta nada e não automatiza ações; a única leitura é a do `Client.txt` (zona,
nível, morte e login) e da classe e do título da janela em primeiro plano. Os números das builds vêm do
[Path of Building Community (PoE2)](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2), que você instala à
parte e aponta nas configurações.

This product isn't affiliated with or endorsed by Grinding Gear Games in any way.

O Lodestar nasceu como fork do [Guia do Exilado](https://github.com/zahduk/guia-do-exilado) (MIT), de Zahduk, e foi
reduzido ao laboratório de builds (`docs/decisoes.md` D25 a D27), com a campanha de volta na D33.

Status: MVP em desenvolvimento. Ainda não há release do Lodestar.

## Documentação do projeto
- [docs/copiloto/build-lab.md](docs/copiloto/build-lab.md): como o Build Lab funciona e como testar
- [docs/README.md](docs/README.md): índice
- [docs/decisoes.md](docs/decisoes.md): decisões tomadas e pendentes
- [docs/referencias/guia-do-exilado.md](docs/referencias/guia-do-exilado.md): avaliação do Guia do Exilado (base do fork)
- [docs/pesquisa/](docs/pesquisa/): pesquisa das APIs oficiais da GGG para PoE2
- Segurança, privacidade e regras da GGG (herdados do Guia do Exilado): [docs/SEGURANCA.md](docs/SEGURANCA.md),
  [docs/PRIVACIDADE.md](docs/PRIVACIDADE.md), [docs/POLITICAS_GGG.md](docs/POLITICAS_GGG.md)

## Para desenvolvedores
Requisitos: Windows e Node.js >= 24. A interface (React + Vite) fica em `ui/`, com dependências próprias.

    npm ci          # instala também as dependências de ui/ (script postinstall)
    npm run dev     # sobe o Vite na porta 4310 e abre o Electron
    npm run build   # build da interface em ui/dist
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
Lodestar is a Windows desktop app for **Path of Exile 2** (Electron, React interface in `ui/`), Portuguese first with
English available. It is a build lab: you import a build, talk to an agent, and it tests ideas. The agent proposes
hypotheses and Path of Building 2 does the math; no number comes from the model. Builds have revisions and branches,
and nothing is overwritten. It also tracks the campaign (tab and HUD over the game) by reading only the game's
`Client.txt` and the foreground window title. It runs apart from the game: no memory reading, no injection, no
automation. It started as a fork of [Guia do Exilado](https://github.com/zahduk/guia-do-exilado) (MIT) by Zahduk and was
reduced to the build lab (`docs/decisoes.md` D25 to D27). Development: `npm ci` (it also installs `ui/`), then
`npm run dev`; `npm run dist` builds the installer and the portable app in `release/`. License: MIT, see
[LICENSE](LICENSE) and [NOTICE.md](NOTICE.md).
