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
