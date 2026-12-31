<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-active.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# create-mailwoman

Vá de um diretório vazio a um projeto Mailwoman em execução com um único comando. Escolha entre cinco modelos prontos para produção que cobrem análise WASM no navegador, APIs em Docker, proxies de geocodificação drop-in, deduplicação de CRM e camadas privadas de endereços BYOD.

## Início rápido

Execute o assistente interativo:

```sh
npm create mailwoman
```

Ou passe flags para gerar a estrutura do projeto sem prompts interativos:

```sh
npm create mailwoman my-app -- --template checkout-browser --yes
```

Requer Node.js 24+ (`^24.24 || >=26.15.1`).

## Modelos

| Modelo               | O que você recebe                                                                                                                                                             |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `checkout-browser`   | Analisador de endereços de campo único no navegador com Vite + TypeScript baseado em [`@mailwoman/browser-runtime`](https://www.npmjs.com/package/@mailwoman/browser-runtime) |
| `api-docker`         | Stack Docker Compose para `ghcr.io/sister-software/mailwoman` com montagens de dados somente leitura e um script de smoke test                                                |
| `drop-in-proxy`      | Servidor de compatibilidade para Nominatim, Photon ou libpostal com um script de comparação de tráfego sombra (shadow traffic)                                                |
| `warehouse-dedupe`   | Análise em lote de endereços de CRM em CSV e JSONL e deduplicação Fellegi-Sunter com `mailwoman` e `@mailwoman/match`                                                         |
| `byod-address-layer` | Construtor privado de camada de endereços SQLite (`custom-address-points` e `os-addressbase`), servidor OGC API e delegação opcional `--with-os` para Ordnance Survey         |

Os arquivos iniciais gerados usam `UNLICENSED` por padrão para que o código-base gerado nunca coloque o código da sua aplicação sob AGPL. Os pacotes Mailwoman usados em tempo de execução mantêm sua própria licença dupla.

## Flags da CLI

| Flag                           | Descrição                                                                           |
| ------------------------------ | ----------------------------------------------------------------------------------- |
| `-t, --template <name>`        | Nome do modelo inicial                                                              |
| `--adapter <name>`             | Adaptador de proxy para `drop-in-proxy` (`nominatim`, `photon`, `libpostal`, `all`) |
| `--with-os`                    | Incluir auxiliar opcional do Ordnance Survey Data Hub em `byod-address-layer`       |
| `--pm <manager>`               | Gerenciador de pacotes para instalações (`npm`, `yarn`, `pnpm`, `bun`)              |
| `--mailwoman-version <semver>` | Fixar uma versão específica dos pacotes Mailwoman                                   |
| `-y, --yes`                    | Aceitar padrões sem prompts interativos                                             |
| `--install` / `--no-install`   | Executar ou pular a instalação de dependências                                      |
| `--force`                      | Gravar em um diretório de destino não vazio                                         |
| `--list`                       | Listar modelos disponíveis e sair                                                   |
| `-v, --version`                | Exibir a versão e sair                                                              |
| `-h, --help`                   | Exibir a ajuda e sair                                                               |

## Próximos passos

Após gerar o projeto, acesse o novo diretório e execute o comando inicial do modelo:

```sh
# checkout-browser
cd my-app && npm run dev

# api-docker
cd my-app && cp .env.example .env && node scripts/pull-data.mjs && docker compose up -d

# drop-in-proxy
cd my-app && npm run start:libpostal

# warehouse-dedupe
cd my-app && npm run dedupe

# byod-address-layer
cd my-app && npm run build:custom:dry
```

## Licença

Licenciado sob `MIT` (veja [`LICENSE`](./LICENSE)). Os pacotes de execução Mailwoman instalados pelos modelos gerados permanecem sob licença dupla `AGPL-3.0-only OR LicenseRef-Commercial` — veja [mailwoman.post/license](https://mailwoman.post/license).
