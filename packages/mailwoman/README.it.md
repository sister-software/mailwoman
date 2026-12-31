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

# mailwoman

<p>
  <a href="https://www.npmjs.com/package/mailwoman"><img alt="versione npm" src="https://img.shields.io/npm/v/mailwoman?color=ff00b0&label=npm"></a>
  <a href="https://github.com/sister-software/mailwoman/actions/workflows/test.yml"><img alt="Test" src="https://img.shields.io/github/actions/workflow/status/sister-software/mailwoman/test.yml?branch=main&label=tests"></a>
  <a href="https://www.bestpractices.dev/projects/13577"><img alt="OpenSSF Best Practices" src="https://www.bestpractices.dev/projects/13577/badge"></a>
  <img alt="licenza" src="https://img.shields.io/npm/l/mailwoman?color=663399">
  <img alt="versione Node" src="https://img.shields.io/node/v/mailwoman?color=339933">
</p>

Analizza, geocodifica e abbina indirizzi internazionali offline in Node.js, container e browser.

`mailwoman` si installa con un solo `npm install` che include una CLI, una libreria TypeScript e il modello neurale globale da ~22 MiB che copre oltre 215 regioni in caratteri latini e CJK. Combinalo con i livelli dati SQLite locali per geocodificare l'intero pianeta in meno di 1 GB di RAM, con `@mailwoman/match` e `@mailwoman/entity-resolution` per l'abbinamento dei record basato sui componenti oppure con i server drop-in Nominatim, Photon, libpostal e OGC API.

## Avvio rapido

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

Richiede Node.js 24+ (`^24.24 || >=26.15.1`).

## Come funziona

Mailwoman divide la comprensione degli indirizzi in due metà ben distinte:

- **Un encoder neurale compatto apprende la grammatica.** Un transformer byte-stem da 22,6M parametri esegue classificazione di token BIO su uno schema postale a 49 etichette. È non generativo, deterministico e veloce su CPU.
- **Un gazetteer locale conosce la geografia.** Un database SQLite Who's On First con tracciamento della provenienza risolve i componenti analizzati in luoghi reali e coordinate.

La conoscenza geografica arriva in inferenza come ancore di input soft — guida la classificazione senza sovrascrivere il modello. Ogni nodo analizzato registra un punteggio di confidenza del decoder e una tabella di calibrazione isotonica opzionale può mappare i punteggi grezzi alle frequenze osservate per una versione corrispondente del modello.

## CLI

```sh
# Analizza un indirizzo
mailwoman parse "123 Main St, Springfield, IL 62701"

# Analizza con una lingua locale esplicita
mailwoman parse "10 Rue de la Paix, 75002 Paris" --locale fr-FR

# Scarica il gazetteer mondiale dei luoghi e geocodifica in locale
mailwoman data pull places
mailwoman geocode "1600 Amphitheatre Pkwy, Mountain View, CA 94043"

# Elenca i luoghi amministrativi in un bounding box
mailwoman places --bbox=-0.2,51.45,0.05,51.55 --depth locality --format text

# Cerca punti di interesse vicino a un luogo di riferimento
mailwoman poi "Chinese restaurants in London"

# Deduplica i record tra dataset
mailwoman registry run --sources config.json --out entities.geojson

# Verifica l'installazione locale e mostra i comandi di correzione rapida
mailwoman doctor
```

## API della libreria

`createParser` carica il modello globale incluso una sola volta e lo mantiene pronto tra una chiamata e l'altra. Rilascialo automaticamente con `await using`, oppure mantieni un'istanza in un server persistente e chiama `await parser[Symbol.asyncDispose]()` allo spegnimento.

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

Ogni chiamata restituisce un `PipelineResult` contenente:

- `tree` — `AddressTree` gerarchico con punteggio di confidenza su ogni nodo
- `kind` — tipo di query rilevato (`structured_address`, `postcode_only`, `locality_only`, …) e confidenza
- `locale` — locale rilevato o imposto
- `queryShape` — prior strutturali dell'input
- `timing` — suddivisione dei tempi di esecuzione per fase

## Geocodifica di indirizzi e livelli spaziali

Scarica il gazetteer mondiale con `mailwoman data pull places`, oppure installa `@mailwoman/resolver-wof-sqlite` per la risoluzione programmatica delle coordinate:

```sh
# Risoluzione delle coordinate (`mailwoman geocode` e `--resolve`)
npm install @mailwoman/resolver-wof-sqlite
```

Da codice, abbina `WOFCandidateTableLookup` (da `@mailwoman/resolver-wof-sqlite`) con `createWOFResolver` (da `@mailwoman/resolver`) e passa il resolver a `createRuntimePipeline` da `mailwoman/engine/runtime-pipeline`. Le radici risolte di `result.tree` conterranno quindi un `placeID` e una coordinata.

Quando non corrisponde alcun livello di punti indirizzo o di interpolazione stradale, la risoluzione segue una scala amministrativa di coordinate calibrata sulla geografia di ciascun paese:

```text
GB unit / NL PC6 / CA urban LDU   →   postcode, locality, dependent_locality, region, country
Germania                           →   postcode, locality, dependent_locality, region, country
tutti gli altri paesi              →   locality, dependent_locality, postcode, region, country
```

Per distribuzioni su browser e Worker, consulta [`@mailwoman/browser-runtime`](https://www.npmjs.com/package/@mailwoman/browser-runtime) per l'inferenza WASM SIMD (`model.mwn1`) e un Parser Web Worker fuori dal thread principale.

## Aggregazione di punti di interesse

Classifica città, regioni o paesi da `poi-rollups.db` e `admin-global-priority.db` con `mailwoman/poi/aggregate`:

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

## Pacchetti dell'ecosistema

Ogni fase della pipeline e ogni superficie di runtime è distribuita come pacchetto separato. `mailwoman` collega lo stack principale pronto all'uso.

| Pacchetto                                                                                          | Ruolo                                                                                                                                |
| -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| [`mailwoman`](https://www.npmjs.com/package/mailwoman)                                             | CLI principale e libreria `createParser`                                                                                             |
| [`create-mailwoman`](https://www.npmjs.com/package/create-mailwoman)                               | Scaffolder di progetti per browser, Docker, proxy, deduplicazione e flussi BYOD                                                      |
| [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core)                                 | Tipi core, coordinatore di pipeline, decoder e dizionari                                                                             |
| [`@mailwoman/neural`](https://www.npmjs.com/package/@mailwoman/neural)                             | Runtime di inferenza neurale (Rust N-API `NativeNeuralRunner` predefinito in Node con fallback ONNX Runtime e WASM SIMD nei browser) |
| [`@mailwoman/neural-weights-en-us`](https://www.npmjs.com/package/@mailwoman/neural-weights-en-us) | Pesi del modello byte-stem globale en-US inclusi                                                                                     |
| [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex)                               | Tabelle postali di riferimento, regole per paese e formattazione degli indirizzi                                                     |
| [`@mailwoman/browser-runtime`](https://www.npmjs.com/package/@mailwoman/browser-runtime)           | Loader di release per browser, client parser Web Worker e pacchetti offline                                                          |
| [`@mailwoman/api`](https://www.npmjs.com/package/@mailwoman/api)                                   | API unificata HTTP + OGC (Common, Features, Search, DGGS) + OpenAPI 3.1                                                              |
| [`@mailwoman/mcp`](https://www.npmjs.com/package/@mailwoman/mcp)                                   | Server MCP locale per agenti IA                                                                                                      |
| [`@mailwoman/nominatim`](https://www.npmjs.com/package/@mailwoman/nominatim)                       | API HTTP drop-in compatibile con Nominatim                                                                                           |
| [`@mailwoman/photon`](https://www.npmjs.com/package/@mailwoman/photon)                             | API HTTP drop-in di completamento automatico compatibile con Photon                                                                  |
| [`@mailwoman/libpostal`](https://www.npmjs.com/package/@mailwoman/libpostal)                       | API HTTP drop-in di parsing ed espansione compatibile con libpostal                                                                  |
| [`@mailwoman/maplibre-geocoder`](https://www.npmjs.com/package/@mailwoman/maplibre-geocoder)       | Controllo geocoder MapLibre GL JS senza React e adattatore HTTP                                                                      |
| [`@mailwoman/react`](https://www.npmjs.com/package/@mailwoman/react)                               | Componenti explorer React e hook headless                                                                                            |
| [`@mailwoman/entity-resolution`](https://www.npmjs.com/package/@mailwoman/entity-resolution)       | Deduplicazione degli indirizzi e abbinamento dei record tra dataset                                                                  |

## Documentazione

- [Documentazione e guide](https://mailwoman.post)
- [Panoramica del prodotto](https://mailwoman.post/product)
- [Repository GitHub](https://github.com/sister-software/mailwoman)

## Licenza

Doppia licenza sotto `AGPL-3.0-only OR LicenseRef-Commercial`. La licenza commerciale esonera dagli obblighi di condivisione del codice sorgente della AGPL — consulta [mailwoman.post/license](https://mailwoman.post/license).
