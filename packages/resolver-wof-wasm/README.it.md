<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-active.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/resolver-wof-wasm

Un risolutore di luoghi Who's On First lato browser basato su [`@sqlite.org/sqlite-wasm`](https://www.npmjs.com/package/@sqlite.org/sqlite-wasm). Interroga database SQLite ospitati da diversi gigabyte direttamente dal browser usando richieste HTTP byte-range multiplexate, oppure apri database più piccoli in memoria.

## Installazione

```sh
npm install @mailwoman/resolver-wof-wasm @sqlite.org/sqlite-wasm
```

## Avvio rapido

Apri un database di candidati ospitato tramite richieste HTTP `Range` con `openRangeDatabase` e interrogalo mediante `WOFCandidateTableLookup`:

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

Il secondo argomento di `openRangeDatabase` è una directory della stessa origine contenente i file di runtime SQLite preparati (`range-worker.js`, `fetch-helper.js` e `@sqlite.org/sqlite-wasm`). Chiama `stageSQLiteRuntimeAssets` da `@mailwoman/resolver-wof-wasm/host-assets` durante la build per copiare tali file nella posizione corretta. L'host del database deve rispondere alle richieste `Range` con `206 Partial Content` e `Content-Range`.

## Strategie di caricamento

- **Letture per intervallo di byte (`openRangeDatabase`):** Esegue il multiplexing dei database aperti tramite un singolo Web Worker condiviso per URL di runtime preparato, supportato da una cache LRU di blocchi da 64 MiB in chunk da 64 KiB. Quando l'isolamento cross-origin (`COOP` e `COEP`) è attivo, un fetch helper annidato trasmette le letture per intervallo in modo asincrono tramite `SharedArrayBuffer`. Alla chiusura dell'ultimo handle, il worker condiviso termina e rilascia il proprio heap WebAssembly.
- **Letture dell'intero file nel worker (`openWholeDatabase`):** Scarica un database compatto (inclusi file `.gz`) in memoria all'interno del worker condiviso per indici offline a singola richiesta.
- **FTS5 diretto in memoria (`loadSlimWOFDatabase` + `WOFWasmPlaceLookup`):** Carica un piccolo file SQLite WOF o un `Uint8Array` direttamente in `@sqlite.org/sqlite-wasm` per distribuzioni statiche autonome:

```ts
import { loadSlimWOFDatabase, WOFWasmPlaceLookup } from "@mailwoman/resolver-wof-wasm"
import wasmURL from "@sqlite.org/sqlite-wasm/sqlite3.wasm?url"

const { db } = await loadSlimWOFDatabase({ source: "/static/wof.db", wasmURL })
using lookup = new WOFWasmPlaceLookup({ db })

const matches = await lookup.findPlace({ text: "Springfield", placetype: "locality", country: "US" })
```

## Ricerche e client ospitati

| Sottopercorso                                   | Ruolo                                                                                         |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `@mailwoman/resolver-wof-wasm/httpvfs/database` | `openRangeDatabase`, `openWholeDatabase`, `rangeWorkerMemory`, `isSQLiteReadFailure`          |
| `@mailwoman/resolver-wof-wasm/httpvfs/resolver` | `WOFCandidateTableLookup` e `makeRangePolygonLookup`                                          |
| `@mailwoman/resolver-wof-wasm/host-assets`      | Helper di build `stageSQLiteRuntimeAssets` per Vite e host statici                            |
| `@mailwoman/resolver-wof-wasm/browser-cascade`  | Cascata di selezione pin nel browser allineata ai livelli CAP di `@mailwoman/codex`           |
| `@mailwoman/resolver-wof-wasm/remote/*`         | Client HTTP tipizzati per route ospitate di completamento automatico, geometria, POI e strade |

## Correlati

- [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver) — risoluzione a livello di albero e passaggi di coerenza
- [`@mailwoman/resolver-wof-sqlite`](https://www.npmjs.com/package/@mailwoman/resolver-wof-sqlite) — controparte SQLite per Node.js
- [Documentazione di Mailwoman](https://mailwoman.post)

## Licenza

Doppia licenza `AGPL-3.0-only OR LicenseRef-Commercial`. La licenza commerciale esonera dagli obblighi di condivisione del codice sorgente dell'AGPL — consulta [mailwoman.post/license](https://mailwoman.post/license). I dati Who's On First sono concessi separatamente in licenza CC-BY 4.0.
