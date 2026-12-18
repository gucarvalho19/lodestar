# Lodestar

Laboratório de builds para **Path of Exile 2** (Windows), em português (inglês também disponível). Você importa uma
build, conversa com um agente e ele testa ideias de verdade: propõe hipóteses, o Path of Building 2 calcula cada uma, e o
resultado volta com o que foi simulado, o que não pôde ser verificado e o que falhou. As builds têm revisões e branches;
nada é sobrescrito.

O app roda separado do jogo: não lê memória, não injeta nada e não automatiza ações. Os números vêm do
[Path of Building Community (PoE2)](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2), que você instala à
parte e aponta nas configurações.

This product isn't affiliated with or endorsed by Grinding Gear Games in any way.

O Lodestar nasceu como fork do [Guia do Exilado](https://github.com/zahduk/guia-do-exilado) (MIT), de Zahduk, e foi
reduzido ao laboratório de builds (`docs/decisoes.md` D24 a D26).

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

    npm ci
    npm run ui:install   # dependências da interface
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
Lodestar is a Windows companion app for **Path of Exile 2**, Portuguese first (English available): campaign guide and
timer, HUD and overlays on top of the game, price check, economy, search regex, crafting, builds and a Path of Building 2
comparator, loot filter and guides. It is a fork of [Guia do Exilado](https://github.com/zahduk/guia-do-exilado) (MIT)
by Zahduk, starting from v0.8.0. Development: `npm ci`, then `npm run dev`; `npm run dist` builds the installer and the
portable app in `release/`. License: MIT, see [LICENSE](LICENSE) and [NOTICE.md](NOTICE.md).
