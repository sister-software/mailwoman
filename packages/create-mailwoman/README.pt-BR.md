<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-1d40bc?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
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

Requer Node.js 24+ (`^24.22.3 || >=26.13.1`).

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

Licenciamento duplo sob `AGPL-3.0-only OR LicenseRef-Commercial`. A licença comercial dispensa as obrigações de compartilhamento de código-fonte da AGPL — veja [mailwoman.post/license](https://mailwoman.post/license).
