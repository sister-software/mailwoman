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

# mailwoman

<p>
  <a href="https://www.npmjs.com/package/mailwoman"><img alt="npm-Version" src="https://img.shields.io/npm/v/mailwoman?color=ff00b0&label=npm"></a>
  <a href="https://github.com/sister-software/mailwoman/actions/workflows/test.yml"><img alt="Tests" src="https://img.shields.io/github/actions/workflow/status/sister-software/mailwoman/test.yml?branch=main&label=tests"></a>
  <a href="https://www.bestpractices.dev/projects/13577"><img alt="OpenSSF Best Practices" src="https://www.bestpractices.dev/projects/13577/badge"></a>
  <img alt="Lizenz" src="https://img.shields.io/npm/l/mailwoman?color=663399">
  <img alt="Node-Version" src="https://img.shields.io/node/v/mailwoman?color=339933">
</p>

Internationale Adressen offline parsen, geokodieren und abgleichen – in Node.js, Containern und Browsern.

`mailwoman` wird über ein einziges `npm install` ausgeliefert und enthält eine CLI, eine TypeScript-Bibliothek sowie das ~22 MiB große globale neuronale Modell für über 215 Regionen in lateinischer und CJK-Schrift. Kombinieren Sie es mit lokalen SQLite-Datenebenen für weltweite Geokodierung in < 1 GB RAM, mit `@mailwoman/match` und `@mailwoman/entity-resolution` für komponentenbewussten Datensatzabgleich oder mit Drop-in-Servern für Nominatim, Photon, libpostal und OGC API.

## Schnellstart

```sh
npx mailwoman parse "1600 Amphitheatre Parkway, Mountain View, CA 94043"
```

```sh
npm install mailwoman
```

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser()

const { tree } = await parser.parse("1600 Amphitheatre Parkway, Mountain View, CA 94043")
console.log(decodeAsJSON(tree))
// {
//   house_number: "1600",
//   street: "Amphitheatre",
//   street_suffix: "Parkway",
//   locality: "Mountain View",
//   region: "CA",
//   postcode: "94043"
// }
```

Erfordert Node.js 24+ (`^24.24 || >=26.15.1`).

## Funktionsweise

Mailwoman teilt das Adressverständnis in zwei klar getrennte Teile:

- **Ein kompakter neuronaler Encoder lernt die Grammatik.** Ein Byte-Stem-Transformer mit 22,6 Mio. Parametern führt eine BIO-Token-Klassifikation über ein 49-Label-Postschema aus. Er ist nicht-generativ, deterministisch und schnell auf der CPU.
- **Ein lokales Ortsverzeichnis kennt die Geografie.** Eine herkunftsdokumentierte Who's-On-First-SQLite-Datenbank löst geparste Komponenten in reale Orte und Koordinaten auf.

Geografisches Wissen fließt bei der Inferenz als weiche Eingabeanker ein – es leitet die Klassifikation, ohne das Modell zu überschreiben. Jeder geparste Knoten speichert einen Konfidenzwert des Decoders, und eine optionale isotonische Kalibrierungstabelle bildet Rohwerte auf beobachtete Häufigkeiten einer passenden Modellversion ab.

## CLI

```sh
# Adresse parsen
mailwoman parse "123 Main St, Springfield, IL 62701"

# Mit explizitem Locale parsen
mailwoman parse "10 Rue de la Paix, 75002 Paris" --locale fr-FR

# Weltweites Ortsverzeichnis laden und lokal geokodieren
mailwoman data pull places
mailwoman geocode "1600 Amphitheatre Pkwy, Mountain View, CA 94043"

# Verwaltungsorte in einer Bounding-Box auflisten
mailwoman places --bbox=-0.2,51.45,0.05,51.55 --depth locality --format text

# Points of Interest nahe einem Ankerort suchen
mailwoman poi "Chinese restaurants in London"

# Datensätze über mehrere Quellen hinweg deduplizieren
mailwoman registry run --sources config.json --out entities.geojson

# Lokale Installation prüfen und Ein-Befehl-Korrekturen anzeigen
mailwoman doctor
```

## Bibliotheks-API

`createParser` lädt das gebündelte globale Modell einmal und hält es über mehrere Aufrufe hinweg warm. Geben Sie es automatisch über `await using` frei, oder halten Sie eine Instanz in einem langlebigen Server vor und rufen Sie beim Herunterfahren `await parser[Symbol.asyncDispose]()` auf.

```ts
import { createParser, decodeAsJSON, decodeAsTuples } from "mailwoman"

await using parser = await createParser({
	locale: "en-US",
	caseNormalization: "title-case",
})

const result = await parser.parse("350 5th Ave, New York, NY 10118", {
	locale: "en-US",
	placerCountryUse: "filter",
})

const json = decodeAsJSON(result.tree)
const tuples = decodeAsTuples(result.tree)

for (const root of result.tree.roots) {
	console.log(`${root.tag}: "${root.value}" (${root.confidence.toFixed(2)})`)
}
```

Jeder Aufruf gibt ein `PipelineResult` zurück, das Folgendes enthält:

- `tree` – hierarchischer `AddressTree` mit einem Konfidenzwert an jedem Knoten
- `kind` – erkannter Abfragetyp (`structured_address`, `postcode_only`, `locality_only`, …) und Konfidenz
- `locale` – erkanntes oder explizit gesetztes Locale
- `queryShape` – strukturelle Eingabe-Priors
- `timing` – Laufzeitaufschlüsselung pro Verarbeitungsstufe

## Adressen geokodieren und räumliche Ebenen

Laden Sie das weltweite Ortsverzeichnis mit `mailwoman data pull places` herunter oder installieren Sie `@mailwoman/resolver-wof-sqlite` für die programmatische Koordinatenauflösung:

```sh
# Koordinatenauflösung (`mailwoman geocode` und `--resolve`)
npm install @mailwoman/resolver-wof-sqlite
```

Programmatisch kombinieren Sie `WOFCandidateTableLookup` (aus `@mailwoman/resolver-wof-sqlite`) mit `createWOFResolver` (aus `@mailwoman/resolver`) und übergeben den Resolver an `createRuntimePipeline` aus `mailwoman/engine/runtime-pipeline`. Aufgelöste Wurzeln in `result.tree` enthalten anschließend eine `placeID` und eine Koordinate.

Wenn weder eine Adresspunkt- noch eine Straßeninterpolations-Ebene greift, durchläuft die Auflösung eine administrative Koordinatenleiter, die auf die Geografie des jeweiligen Landes abgestimmt ist:

```text
GB unit / NL PC6 / CA urban LDU   →   postcode, locality, dependent_locality, region, country
Germany                            →   postcode, locality, dependent_locality, region, country
all other countries                →   locality, dependent_locality, postcode, region, country
```

Für Browser- und Worker-Deployments siehe [`@mailwoman/browser-runtime`](https://www.npmjs.com/package/@mailwoman/browser-runtime) mit WASM-SIMD-Inferenz (`model.mwn1`) und einem Parser Web Worker außerhalb des Hauptthreads.

## Aggregation von Points of Interest

Erstellen Sie Ranglisten für Städte, Regionen oder Länder aus `poi-rollups.db` und `admin-global-priority.db` mit `mailwoman/poi/aggregate`:

```ts
import { wofExtractPathsByName } from "@mailwoman/resolver-wof-sqlite/paths"
import { poiRollupsDatabasePath, type POIRollupDatabase } from "@mailwoman/resolver-wof-sqlite/poi"
import type { PopulationDatabase } from "@mailwoman/resolver-wof-sqlite/population"
import { openBuiltClient } from "@mailwoman/sqlite/sealed"
import { aggregatePOIs, POIAggregateGroupBy, POIAggregateMetric } from "mailwoman/poi/aggregate"

using rollupsDB = await openBuiltClient<POIRollupDatabase>(poiRollupsDatabasePath())
using adminDB = await openBuiltClient<PopulationDatabase>(wofExtractPathsByName().adminGlobalPriority)

const result = await aggregatePOIs(
	{
		category: "Chinese restaurants",
		groupBy: POIAggregateGroupBy.Country,
		grouping: "europe",
		metric: POIAggregateMetric.PerCapita,
		limit: 10,
	},
	{ rollupsDB, adminDB }
)
```

## Ökosystem-Pakete

Jede Pipeline-Stufe und jede Laufzeit-Oberfläche erscheint als eigenes Paket. `mailwoman` verdrahtet den Kern-Stack sofort einsatzbereit.

| Paket                                                                                              | Aufgabe                                                                                                                            |
| -------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| [`mailwoman`](https://www.npmjs.com/package/mailwoman)                                             | Zentrale CLI und `createParser`-Bibliothek                                                                                         |
| [`create-mailwoman`](https://www.npmjs.com/package/create-mailwoman)                               | Projekt-Scaffolder für Browser-, Docker-, Proxy-, Deduplizierungs- und BYOD-Workflows                                              |
| [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core)                                 | Kerntypen, Pipeline-Koordinator, Decoder und Wörterbücher                                                                          |
| [`@mailwoman/neural`](https://www.npmjs.com/package/@mailwoman/neural)                             | Neuronale Inferenz-Laufzeit (Rust-N-API `NativeNeuralRunner` als Standard in Node mit ONNX-Runtime-Fallback, WASM SIMD im Browser) |
| [`@mailwoman/neural-weights-en-us`](https://www.npmjs.com/package/@mailwoman/neural-weights-en-us) | Gebündelte Gewichte des globalen en-US-Byte-Stem-Modells                                                                           |
| [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex)                               | Post-Referenztabellen, Länderregeln und Adressformatierung                                                                         |
| [`@mailwoman/browser-runtime`](https://www.npmjs.com/package/@mailwoman/browser-runtime)           | Browser-Release-Loader, Web-Worker-Parser-Client und Offline-Pakete                                                                |
| [`@mailwoman/api`](https://www.npmjs.com/package/@mailwoman/api)                                   | Vereinheitlichte HTTP- + OGC-API (Common, Features, Search, DGGS) + OpenAPI 3.1                                                    |
| [`@mailwoman/mcp`](https://www.npmjs.com/package/@mailwoman/mcp)                                   | Lokaler MCP-Server für KI-Agenten                                                                                                  |
| [`@mailwoman/nominatim`](https://www.npmjs.com/package/@mailwoman/nominatim)                       | Drop-in-HTTP-API kompatibel zu Nominatim                                                                                           |
| [`@mailwoman/photon`](https://www.npmjs.com/package/@mailwoman/photon)                             | Drop-in-HTTP-API für Autovervollständigung kompatibel zu Photon                                                                    |
| [`@mailwoman/libpostal`](https://www.npmjs.com/package/@mailwoman/libpostal)                       | Drop-in-HTTP-API für Parse und Expand kompatibel zu libpostal                                                                      |
| [`@mailwoman/maplibre-geocoder`](https://www.npmjs.com/package/@mailwoman/maplibre-geocoder)       | React-freies MapLibre-GL-JS-Geocoder-Steuerelement und HTTP-Adapter                                                                |
| [`@mailwoman/react`](https://www.npmjs.com/package/@mailwoman/react)                               | React-Explorer-Komponenten und Headless-Hooks                                                                                      |
| [`@mailwoman/entity-resolution`](https://www.npmjs.com/package/@mailwoman/entity-resolution)       | Datensatzübergreifende Adressdeduplizierung und Datensatzabgleich                                                                  |

## Dokumentation

- [Dokumentation und Leitfäden](https://mailwoman.post)
- [Produktübersicht](https://mailwoman.post/product)
- [GitHub-Repository](https://github.com/sister-software/mailwoman)

## Lizenz

Doppellizenziert unter `AGPL-3.0-only OR LicenseRef-Commercial`. Eine kommerzielle Lizenz hebt die AGPL-Quellcode-Weitergabepflicht auf – siehe [mailwoman.post/license](https://mailwoman.post/license).
