<p align="center">
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/mailwoman/README.md"><img src="https://mailwoman.post/img/badges/lang-en-active.svg" alt="English"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/mailwoman/README.de.md"><img src="https://mailwoman.post/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/mailwoman/README.es.md"><img src="https://mailwoman.post/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/mailwoman/README.fr.md"><img src="https://mailwoman.post/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/mailwoman/README.it.md"><img src="https://mailwoman.post/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/mailwoman/README.pt-BR.md"><img src="https://mailwoman.post/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/mailwoman/README.ar.md"><img src="https://mailwoman.post/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/mailwoman/README.zh-Hans.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/mailwoman/README.zh-Hant.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/mailwoman/README.ja.md"><img src="https://mailwoman.post/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/mailwoman/README.ko.md"><img src="https://mailwoman.post/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# mailwoman

<p>
  <a href="https://www.npmjs.com/package/mailwoman"><img alt="npm version" src="https://img.shields.io/npm/v/mailwoman?color=ff00b0&label=npm"></a>
  <a href="https://github.com/sister-software/mailwoman/actions/workflows/test.yml"><img alt="Tests" src="https://img.shields.io/github/actions/workflow/status/sister-software/mailwoman/test.yml?branch=main&label=tests"></a>
  <a href="https://www.bestpractices.dev/projects/13577"><img alt="OpenSSF Best Practices" src="https://www.bestpractices.dev/projects/13577/badge"></a>
  <img alt="license" src="https://img.shields.io/npm/l/mailwoman?color=663399">
  <img alt="node version" src="https://img.shields.io/node/v/mailwoman?color=339933">
</p>

Parse, geocode, and match international addresses offline in Node.js, containers, and browsers.

`mailwoman` ships as one `npm install` with a CLI, a TypeScript library, and the ~22 MiB global neural model covering 215+ regions in Latin and CJK scripts. Pair it with local SQLite data layers for full-planet geocoding in under 1 GB of RAM, `@mailwoman/match` and `@mailwoman/entity-resolution` for component-aware record matching, or drop-in Nominatim, Photon, libpostal, and OGC API servers.

## Quick start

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

Requires Node.js 24+ (`^24.24 || >=26.15.1`).

## How it works

Mailwoman splits address understanding into two clean halves:

- **A compact neural encoder learns grammar.** A 22.6M-parameter byte-stem transformer runs BIO token classification over a 49-label postal schema. It is non-generative, deterministic, and fast on CPU.
- **A local gazetteer knows geography.** A provenance-tracked Who's On First SQLite database resolves parsed components to real places and coordinates.

Geographic knowledge arrives at inference as soft input anchors — it guides classification without overriding the model. Each parsed node records a decoder confidence score, and an opt-in isotonic calibration table can map raw scores to observed frequencies for a matching model version.

## CLI

```sh
# Parse an address
mailwoman parse "123 Main St, Springfield, IL 62701"

# Parse with an explicit locale
mailwoman parse "10 Rue de la Paix, 75002 Paris" --locale fr-FR

# Pull the worldwide places gazetteer and geocode locally
mailwoman data pull places
mailwoman geocode "1600 Amphitheatre Pkwy, Mountain View, CA 94043"

# List administrative places in a bounding box
mailwoman places --bbox=-0.2,51.45,0.05,51.55 --depth locality --format text

# Search points of interest near an anchor place
mailwoman poi "Chinese restaurants in London"

# Deduplicate records across datasets
mailwoman registry run --sources config.json --out entities.geojson

# Inspect your local install and see one-command fixes
mailwoman doctor
```

## Library API

`createParser` loads the bundled global model once and keeps it warm across calls. Release it automatically with `await using`, or hold one instance in a long-lived server and call `await parser[Symbol.asyncDispose]()` on shutdown.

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

Every call returns a `PipelineResult` containing:

- `tree` — hierarchical `AddressTree` with a confidence score on every node
- `kind` — detected query kind (`structured_address`, `postcode_only`, `locality_only`, …) and confidence
- `locale` — detected or asserted locale
- `queryShape` — structural input priors
- `timing` — per-stage wall-clock breakdown

## Geocode addresses and spatial layers

Pull the worldwide gazetteer with `mailwoman data pull places`, or install `@mailwoman/resolver-wof-sqlite` for programmatic coordinate resolution:

```sh
# Coordinate resolution (`mailwoman geocode` and `--resolve`)
npm install @mailwoman/resolver-wof-sqlite
```

Programmatically, pair `WOFCandidateTableLookup` (from `@mailwoman/resolver-wof-sqlite`) with `createWOFResolver` (from `@mailwoman/resolver`) and pass the resolver to `createRuntimePipeline` from `mailwoman/engine/runtime-pipeline`. Resolved `result.tree` roots then hold a `placeID` and coordinate.

When no address-point or street-interpolation layer matches, resolution walks an administrative coordinate ladder tuned per country's geography:

```text
GB unit / NL PC6 / CA urban LDU   →   postcode, locality, dependent_locality, region, country
Germany                            →   postcode, locality, dependent_locality, region, country
all other countries                →   locality, dependent_locality, postcode, region, country
```

For browser and Worker deployments, see [`@mailwoman/browser-runtime`](https://www.npmjs.com/package/@mailwoman/browser-runtime) for WASM SIMD inference (`model.mwn1`) and an off-main-thread Parser Web Worker.

## Points of interest aggregation

Rank cities, regions, or countries from `poi-rollups.db` and `admin-global-priority.db` with `mailwoman/poi/aggregate`:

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

## Ecosystem packages

Each pipeline stage and runtime surface ships as its own package. `mailwoman` wires the core stack together out of the box.

| Package                                                                                            | Role                                                                                                                             |
| -------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| [`mailwoman`](https://www.npmjs.com/package/mailwoman)                                             | Umbrella CLI and `createParser` library                                                                                          |
| [`create-mailwoman`](https://www.npmjs.com/package/create-mailwoman)                               | Project scaffolder for browser, Docker, proxy, dedupe, and BYOD workflows                                                        |
| [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core)                                 | Core types, pipeline coordinator, decoder, and dictionaries                                                                      |
| [`@mailwoman/neural`](https://www.npmjs.com/package/@mailwoman/neural)                             | Neural inference runtime (Rust N-API `NativeNeuralRunner` default in Node with ONNX Runtime fallback, and WASM SIMD in browsers) |
| [`@mailwoman/neural-weights-en-us`](https://www.npmjs.com/package/@mailwoman/neural-weights-en-us) | Bundled en-US global byte-stem model weights                                                                                     |
| [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex)                               | Postal reference tables, country rules, and address formatting                                                                   |
| [`@mailwoman/browser-runtime`](https://www.npmjs.com/package/@mailwoman/browser-runtime)           | Browser release loader, Web Worker parser client, and offline packs                                                              |
| [`@mailwoman/api`](https://www.npmjs.com/package/@mailwoman/api)                                   | Unified HTTP + OGC API (Common, Features, Search, DGGS) + OpenAPI 3.1                                                            |
| [`@mailwoman/mcp`](https://www.npmjs.com/package/@mailwoman/mcp)                                   | Local MCP server for AI agents                                                                                                   |
| [`@mailwoman/nominatim`](https://www.npmjs.com/package/@mailwoman/nominatim)                       | Drop-in Nominatim-compatible HTTP API                                                                                            |
| [`@mailwoman/photon`](https://www.npmjs.com/package/@mailwoman/photon)                             | Drop-in Photon-compatible autocomplete HTTP API                                                                                  |
| [`@mailwoman/libpostal`](https://www.npmjs.com/package/@mailwoman/libpostal)                       | Drop-in libpostal-compatible parse and expand HTTP API                                                                           |
| [`@mailwoman/maplibre-geocoder`](https://www.npmjs.com/package/@mailwoman/maplibre-geocoder)       | Zero-React MapLibre GL JS geocoder control and HTTP adapter                                                                      |
| [`@mailwoman/react`](https://www.npmjs.com/package/@mailwoman/react)                               | React explorer components and headless hooks                                                                                     |
| [`@mailwoman/entity-resolution`](https://www.npmjs.com/package/@mailwoman/entity-resolution)       | Cross-dataset address deduplication and record matching                                                                          |

## Documentation

- [Documentation and guides](https://mailwoman.post)
- [Product overview](https://mailwoman.post/product)
- [GitHub repository](https://github.com/sister-software/mailwoman)

## License

Dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`. Commercial licensing waives AGPL source-sharing obligations — see [mailwoman.post/license](https://mailwoman.post/license).
