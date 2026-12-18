<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-1d40bc?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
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
