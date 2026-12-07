# mtpoe2-mvp

App de apoio a **Path of Exile 2** (overlay, price check, economia, crafting, builds, loot filter, campanha), em português.

Este repositório é um **fork do [Guia do Exilado](https://github.com/zahduk/guia-do-exilado)** (MIT), a partir da v0.8.0
(`42e2ca2`). O histórico do projeto original foi mantido; o remoto `upstream` aponta para ele. O plano é estendê-lo com o que
falta em relação ao PoE2 MultiTool, sem copiar código ou dados do MultiTool (ver `CLAUDE.md`).

## Documentação do projeto
- [docs/README.md](docs/README.md): índice
- [docs/decisoes.md](docs/decisoes.md): decisões tomadas e pendentes
- [docs/referencias/guia-do-exilado.md](docs/referencias/guia-do-exilado.md): avaliação do Guia do Exilado (base do fork)
- [docs/pesquisa/](docs/pesquisa/): pesquisa das APIs oficiais da GGG para PoE2
- Documentos herdados do Guia: [docs/POLITICAS_GGG.md](docs/POLITICAS_GGG.md), [docs/SEGURANCA.md](docs/SEGURANCA.md),
  [docs/PRIVACIDADE.md](docs/PRIVACIDADE.md)

## Para desenvolvedores
Requisitos: Node.js 22+ (Windows).

    npm install
    npm run dev     # app com recarga
    npm run dist    # gera instalador e portátil em release/

Testes: `npm run test:<nome>` (lista completa em `package.json`).

## Licença
MIT ([LICENSE](LICENSE)), herdada do Guia do Exilado. Licenças de terceiros: [NOTICE.md](NOTICE.md).

This product isn't affiliated with or endorsed by Grinding Gear Games in any way. Path of Exile é marca registrada da
Grinding Gear Games.
