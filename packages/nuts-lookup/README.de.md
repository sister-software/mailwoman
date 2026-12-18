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

# @mailwoman/nuts-lookup

Löst beliebige Breiten- und Längengrade in der Europäischen Union offline in Millisekunden in ihre Eurostat-NUTS-Hierarchie für statistische Regionen (Ebenen 1, 2 und 3) auf. Führt Punkt-in-Polygon-Abfragen über eine lokale `node:sqlite`-Datenbank aus und lässt sich direkt in [`@mailwoman/annotations`](https://www.npmjs.com/package/@mailwoman/annotations) einbinden.

## Installation

```sh
npm install @mailwoman/nuts-lookup
```

## Schnellstart

Erstellen Sie eine SQLite-Lookup-Datenbank aus einer [Eurostat GISCO](https://ec.europa.eu/eurostat/web/gisco)-NUTS-GeoJSON-Datei und führen Sie Abfragen über die CLI oder Node aus:

```sh
npx @mailwoman/nuts-lookup build --geojson NUTS_RG_03M_2021_4326.geojson --out nuts.db
npx @mailwoman/nuts-lookup --db nuts.db -- 52.52 13.405
# {"nuts":{"level1":"DE3","level2":"DE30","level3":"DE300"}}
```

```ts
import { NUTSLookup, makeNUTSAnnotator } from "@mailwoman/nuts-lookup"

using lookup = new NUTSLookup({ databasePath: "nuts.db" })
lookup.explore(52.52, 13.405)
// { level1: "DE3", level2: "DE30", level3: "DE300" }

const annotator = makeNUTSAnnotator(lookup)
```

Da NUTS-Codes nach Präfix verschachtelt sind (`DE3` → `DE30` → `DE300`), ermittelt `explore()` das tiefste umschließende Polygon und leitet die übergeordneten Ebenen automatisch ab. Koordinaten außerhalb der EU-NUTS-Abdeckung geben `null` zurück.

## Datenherkunft

Erstellt aus Eurostat-GISCO-NUTS-Grenzdateien (© EuroGeographics für die Verwaltungsgrenzen). Dieses Paket enthält keine Grenzdaten. Erstellen Sie die Datenbank aus dem GeoJSON-Download von Eurostat.

## Lizenz

Doppellizenziert unter `AGPL-3.0-only OR LicenseRef-Commercial`. Eine kommerzielle Lizenz befreit von den AGPL-Pflichten zur Quellcode-Weitergabe — siehe [mailwoman.post/license](https://mailwoman.post/license).
