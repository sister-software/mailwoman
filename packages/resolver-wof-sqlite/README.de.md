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

# @mailwoman/resolver-wof-sqlite

Ein schnelles SQLite-[Who's On First](https://whosonfirst.org/)-Gazetteer-Backend für Node.js. Es löst Ortsabfragen mit FTS5, R*Tree-Bounding-Boxes und Kandidatentabellen auf und umfasst FST-v7-Ortsmatcher, Polygon-Containment, Reverse-Geocoding sowie geschlüsselte Adresspunkt-Reader.

## Installation

```sh
npm install @mailwoman/resolver-wof-sqlite
```

Erfordert Node.js 22 oder neuer für das eingebaute `node:sqlite`.

## Schnellstart

```ts
import { WOFSQLitePlaceLookup } from "@mailwoman/resolver-wof-sqlite"

using lookup = new WOFSQLitePlaceLookup({
	databasePath: "/path/to/whosonfirst-data-admin-us-latest.db",
	buildFTS: true,
})

const candidates = await lookup.findPlace({
	text: "Springfield",
	placetype: "locality",
	country: "US",
})

for (const place of candidates) {
	console.log(place.id, place.name, place.lat, place.lon, place.score)
}
```

## Multi-Datenbank-Routing und geografische Filter

Übergeben Sie ein Array von Datenbankpfaden, um administrative und postalische Datenbanken über eine einzige Verbindung einzubinden. Abfragen werden anhand abgeleiteter Schemanamen (`admin_*`, `postalcode_*`) automatisch nach Placetype geroutet, oder Sie vergeben explizite `schemaName`- und `placetypes`-Einträge.

```ts
using lookup = new WOFSQLitePlaceLookup({
	databasePath: ["/data/whosonfirst-data-admin-us-latest.db", "/data/whosonfirst-data-postalcode-us-latest.db"],
})

const near = await lookup.findPlace({
	text: "Springfield",
	placetype: "locality",
	near: { lat: 39.78, lon: -89.65, maxDistanceKm: 200 },
})
```

Filtern Sie Ergebnisse mit `near` für Entfernungsgewichtung und optionale Radiusgrenzen, oder übergeben Sie `bbox` für R*Tree-Bounding-Box-Schnittmengen. Einfache Suchtokens matchen Phrasen, und ein nachgestelltes `*` führt eine FTS5-Präfixsuche aus (etwa `"902*"`).

## FTS5-Index erstellen

Upstream-SQLite-Distributionen von Who's On First enthalten keinen FTS5-Index. Erstellen Sie `place_search` und `place_bbox` einmalig mit `mailwoman gazetteer build fts <path>` oder programmatisch:

```ts
import { DatabaseSync } from "node:sqlite"

import { buildPlaceSearchFTS } from "@mailwoman/resolver-wof-sqlite/fts"

using db = new DatabaseSync("/path/to/wof.db")
const { created, indexedRows } = buildPlaceSearchFTS(db)
```

`WOFSQLitePlaceLookup` prüft bereits bei der Instanziierung, dass jede Datenbank mit einer `spr`-Tabelle auch eine `place_search`-Tabelle und einen routbaren Schemanamen besitzt, und schlägt frühzeitig fehl, statt stillschweigend leere Ergebnisse zurückzugeben.

## Weitere Funktionen

| Export / Unterpfad                                         | Rolle                                                                              |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `WOFCandidateTableLookup`                                  | Einzelabfrage über vorgefertigte Kandidatentabellen                                |
| `WOFReverseGeocoder`                                       | Point-in-Polygon- und Bounding-Box-Reverse-Geocoding                               |
| `WOFPolygonStore` (`./polygon-store`)                      | Gecachte GeoJSON-Polygon-Geometrieabfragen und `containsPoint`                     |
| `placesIntersecting` (`./extent`)                          | Schnittmengen für Bounding-Box- und Polygon-Ausdehnungen mit Flächenanteilen       |
| `resolvePlacePopulations` (`./population`)                 | Kanonische Einwohnerzahl-Abfragen mit Herkunftsjahrgang                            |
| `@mailwoman/resolver-wof-sqlite/fst`                       | FST-v7-Reader und -Serializer für Offline-Autovervollständigung und Decoder-Priors |
| `@mailwoman/resolver-wof-sqlite/address/keys/point-lookup` | Asynchroner geschlüsselter Adresspunkt-Reader für Node, Browser und Worker         |

Jede Instanz von `WOFSQLitePlaceLookup` besitzt eine serialisierte `node:sqlite`-Verbindung. Erstellen Sie für nebenläufige Server eine Lookup-Instanz pro Worker oder Pool-Slot.

## Datenquellenangabe

Daten von Who's On First stehen unter [CC-BY 4.0](https://creativecommons.org/licenses/by/4.0/). Anwendungen, die aufgelöste Who's-On-First-Ergebnisse anzeigen, müssen eine Quellenangabe wie die folgende einbinden:

> Ortsdaten von [Who's On First](https://whosonfirst.org/) © Mapzen und Mitwirkende, CC-BY 4.0.

## Verwandte Pakete

- [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver) — Ranking- und Kohärenz-Engine auf Baumebene
- [`@mailwoman/resolver-wof-wasm`](https://www.npmjs.com/package/@mailwoman/resolver-wof-wasm) — Browser-WebAssembly-Gegenstück
- [`@mailwoman/sqlite`](https://www.npmjs.com/package/@mailwoman/sqlite) — typisierter Kysely-SQLite-Client
- [Mailwoman-Dokumentation](https://mailwoman.post)

## Lizenz

Doppelt lizenziert unter `AGPL-3.0-only OR LicenseRef-Commercial`. Eine kommerzielle Lizenz befreit von den AGPL-Quellcode-Weitergabepflichten — siehe [mailwoman.post/license](https://mailwoman.post/license). Daten von Who's On First sind separat unter CC-BY 4.0 lizenziert.
