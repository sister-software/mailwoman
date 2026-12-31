<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-active.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/resolver-wof-wasm

Ein browserseitiger Who's On First-Orts-Resolver auf Basis von [`@sqlite.org/sqlite-wasm`](https://www.npmjs.com/package/@sqlite.org/sqlite-wasm). Fragen Sie gehostete SQLite-Datenbanken im Multi-Gigabyte-Bereich über gemultiplexte HTTP-Byte-Range-Anfragen direkt im Browser ab oder öffnen Sie kleinere Datenbanken im Arbeitsspeicher.

## Installation

```sh
npm install @mailwoman/resolver-wof-wasm @sqlite.org/sqlite-wasm
```

## Schnellstart

Öffnen Sie eine gehostete Kandidatendatenbank über HTTP-`Range`-Anfragen mit `openRangeDatabase` und fragen Sie sie über `WOFCandidateTableLookup` ab:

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

Das zweite Argument von `openRangeDatabase` ist ein Same-Origin-Verzeichnis mit den bereitgestellten SQLite-Laufzeitdateien (`range-worker.js`, `fetch-helper.js` und `@sqlite.org/sqlite-wasm`). Rufen Sie während Ihres Builds `stageSQLiteRuntimeAssets` aus `@mailwoman/resolver-wof-wasm/host-assets` auf, um diese Dateien an die richtige Stelle zu kopieren. Der Datenbank-Host muss `Range`-Anfragen mit `206 Partial Content` und `Content-Range` beantworten.

## Ladestrategien

- **Byte-Range-Lesezugriffe (`openRangeDatabase`):** Multiplext geöffnete Datenbanken über einen gemeinsamen Web Worker pro bereitgestellter Laufzeit-URL, gestützt auf einen 64-MiB-LRU-Chunk-Cache in 64-KiB-Blöcken. Wenn Cross-Origin Isolation (`COOP` und `COEP`) aktiviert ist, streamt ein verschachtelter Fetch-Helper Bereichslesezugriffe asynchron über `SharedArrayBuffer`. Sobald das letzte Handle geschlossen wird, beendet sich der gemeinsame Worker und gibt seinen WebAssembly-Heap frei.
- **Vollständige Datei-Lesezugriffe im Worker (`openWholeDatabase`):** Lädt eine kompakte Datenbank (einschließlich `.gz`-Dateien) in den Arbeitsspeicher des gemeinsamen Workers für Offline-Indizes mit einer einzigen Anfrage.
- **Direktes FTS5 im Arbeitsspeicher (`loadSlimWOFDatabase` + `WOFWasmPlaceLookup`):** Lädt eine kleine WOF-SQLite-Datei oder ein `Uint8Array` direkt in `@sqlite.org/sqlite-wasm` für eigenständige statische Bereitstellungen:

```ts
import { loadSlimWOFDatabase, WOFWasmPlaceLookup } from "@mailwoman/resolver-wof-wasm"
import wasmURL from "@sqlite.org/sqlite-wasm/sqlite3.wasm?url"

const { db } = await loadSlimWOFDatabase({ source: "/static/wof.db", wasmURL })
using lookup = new WOFWasmPlaceLookup({ db })

const matches = await lookup.findPlace({ text: "Springfield", placetype: "locality", country: "US" })
```

## Lookups und gehostete Clients

| Unterpfad                                       | Aufgabe                                                                                  |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `@mailwoman/resolver-wof-wasm/httpvfs/database` | `openRangeDatabase`, `openWholeDatabase`, `rangeWorkerMemory`, `isSQLiteReadFailure`     |
| `@mailwoman/resolver-wof-wasm/httpvfs/resolver` | `WOFCandidateTableLookup` und `makeRangePolygonLookup`                                   |
| `@mailwoman/resolver-wof-wasm/host-assets`      | Build-Helper `stageSQLiteRuntimeAssets` für Vite und statische Hosts                     |
| `@mailwoman/resolver-wof-wasm/browser-cascade`  | Browser-Pin-Auswahlkaskade, abgestimmt auf Postleitzahlenstufen aus `@mailwoman/codex`   |
| `@mailwoman/resolver-wof-wasm/remote/*`         | Typisierte HTTP-Clients für gehostete Autocomplete-, Geometrie-, POI- und Straßen-Routen |

## Verwandte Pakete

- [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver) — Auflösung auf Baumebene und Kohärenzdurchläufe
- [`@mailwoman/resolver-wof-sqlite`](https://www.npmjs.com/package/@mailwoman/resolver-wof-sqlite) — Node.js-SQLite-Gegenstück
- [Mailwoman-Dokumentation](https://mailwoman.post)

## Lizenz

Doppellizenziert unter `AGPL-3.0-only OR LicenseRef-Commercial`. Eine kommerzielle Lizenz entbindet von den AGPL-Verpflichtungen zur Quellcode-Weitergabe — siehe [mailwoman.post/license](https://mailwoman.post/license). Who's On First-Daten sind separat unter CC-BY 4.0 lizenziert.
