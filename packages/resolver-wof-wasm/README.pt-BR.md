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

# @mailwoman/resolver-wof-wasm

Um resolvedor de lugares Who's On First no navegador baseado em [`@sqlite.org/sqlite-wasm`](https://www.npmjs.com/package/@sqlite.org/sqlite-wasm). Consulte bancos de dados SQLite hospedados de vários gigabytes diretamente do navegador usando requisições HTTP de intervalo de bytes multiplexadas, ou abra bancos menores em memória.

## Instalação

```sh
npm install @mailwoman/resolver-wof-wasm @sqlite.org/sqlite-wasm
```

## Início rápido

Abra um banco de dados de candidatos hospedado via requisições HTTP `Range` com `openRangeDatabase` e consulte-o usando `WOFCandidateTableLookup`:

```ts
import { openRangeDatabase } from "@mailwoman/resolver-wof-wasm/httpvfs/database"
import { WOFCandidateTableLookup } from "@mailwoman/resolver-wof-wasm/httpvfs/resolver"

const database = await openRangeDatabase("https://example.com/candidate.db", "/sqlite")
const lookup = new WOFCandidateTableLookup(database)

const matches = await lookup.findPlace({
	text: "Springfield",
	placetype: "locality",
	country: "US",
	limit: 5,
})

lookup.close()
```

O segundo argumento de `openRangeDatabase` é um diretório da mesma origem contendo os arquivos de runtime do SQLite preparados (`range-worker.js`, `fetch-helper.js` e `@sqlite.org/sqlite-wasm`). Chame `stageSQLiteRuntimeAssets` de `@mailwoman/resolver-wof-wasm/host-assets` durante o seu build para copiar esses arquivos para o destino. O servidor do banco de dados deve responder às requisições `Range` com `206 Partial Content` e `Content-Range`.

## Estratégias de carregamento

- **Leituras por intervalo de bytes (`openRangeDatabase`):** Multiplexa bancos abertos por meio de um único Web Worker compartilhado por URL de runtime preparada, apoiado por um cache LRU de 64 MiB em blocos de 64 KiB. Quando o isolamento entre origens (`COOP` e `COEP`) está ativado, um auxiliar de fetch aninhado transmite leituras de intervalo de forma assíncrona via `SharedArrayBuffer`. Quando o último handle é fechado, o worker compartilhado é encerrado e libera seu heap WebAssembly.
- **Leituras de arquivo completo no worker (`openWholeDatabase`):** Busca um banco de dados compacto (incluindo arquivos `.gz`) para a memória dentro do worker compartilhado para índices offline de requisição única.
- **FTS5 direto em memória (`loadSlimWOFDatabase` + `WOFWasmPlaceLookup`):** Carrega um pequeno arquivo SQLite WOF ou um `Uint8Array` diretamente no `@sqlite.org/sqlite-wasm` para implantações estáticas independentes:

```ts
import { loadSlimWOFDatabase, WOFWasmPlaceLookup } from "@mailwoman/resolver-wof-wasm"
import wasmURL from "@sqlite.org/sqlite-wasm/sqlite3.wasm?url"

const { db } = await loadSlimWOFDatabase({ source: "/static/wof.db", wasmURL })
using lookup = new WOFWasmPlaceLookup({ db })

const matches = await lookup.findPlace({ text: "Springfield", placetype: "locality", country: "US" })
```

## Consultas e clientes hospedados

| Subcaminho                                      | Função                                                                                       |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `@mailwoman/resolver-wof-wasm/httpvfs/database` | `openRangeDatabase`, `openWholeDatabase`, `rangeWorkerMemory`, `isSQLiteReadFailure`         |
| `@mailwoman/resolver-wof-wasm/httpvfs/resolver` | `WOFCandidateTableLookup` e `makeRangePolygonLookup`                                         |
| `@mailwoman/resolver-wof-wasm/host-assets`      | Auxiliar de build `stageSQLiteRuntimeAssets` para Vite e hospedagens estáticas               |
| `@mailwoman/resolver-wof-wasm/browser-cascade`  | Cascata de seleção de marcador no navegador alinhada aos níveis de CEP de `@mailwoman/codex` |
| `@mailwoman/resolver-wof-wasm/remote/*`         | Clientes HTTP tipados para rotas hospedadas de autocompletar, geometria, POI e logradouros   |

## Relacionados

- [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver) — resolução em nível de árvore e etapas de coerência
- [`@mailwoman/resolver-wof-sqlite`](https://www.npmjs.com/package/@mailwoman/resolver-wof-sqlite) — equivalente SQLite para Node.js
- [Documentação do Mailwoman](https://mailwoman.post)

## Licença

Com licença dupla sob `AGPL-3.0-only OR LicenseRef-Commercial`. O licenciamento comercial dispensa as obrigações de compartilhamento de código-fonte da AGPL — veja [mailwoman.post/license](https://mailwoman.post/license). Os dados do Who's On First são licenciados separadamente sob CC-BY 4.0.
