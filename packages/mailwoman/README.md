# mailwoman

**A calibrated, retrieval-augmented postal-address parser.**

Mailwoman parses free-text postal addresses into structured components (house
number, street, locality, region, postcode, country, …) and resolves them to
coordinates via a gazetteer. It is the user-facing CLI and library entry point
for the Mailwoman ecosystem.

```sh
# CLI — parse an address
npx mailwoman parse "1600 Amphitheatre Parkway, Mountain View, CA 94043"
```

```ts
// Library — parse programmatically
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser()

const { tree } = await parser.parse("1600 Amphitheatre Parkway, Mountain View, CA 94043")
console.log(decodeAsJSON(tree))
// { region: "CA", locality: "Mountain View", street: "Amphitheatre",
//   house_number: "1600", street_suffix: "Parkway", postcode: "94043" }
```

## What it does

Mailwoman **isn't** an LLM and none of it is generative. It is a small
transformer encoder (~30M params) doing BIO token classification over a 33-label
address schema. That plain NER design suits short, structured strings.

The design splits the problem in two:

- **The model learns the grammar** — a sequence labeler trained from scratch
  on a diverse corpus of real and synthetic addresses.
- **The gazetteer knows the atlas** — a provenance-tracked Who's On First
  database that resolves parsed components to real-world places and coordinates.

Knowledge arrives at inference as _soft input features_ (anchors) — it
informs, never overrides. If you know RAG from the LLM world, this is RAG
for token classification.

## Installation

```sh
# Parser: CLI, neural runtime and the US-English model weights
npm install mailwoman

# Optional: coordinate resolution (the `geocode` command + `--resolve`)
npm install @mailwoman/resolver-wof-sqlite

# Optional: French model
npm install @mailwoman/neural-weights-fr-fr
```

Requires Node.js ≥ 22.5.1.

## CLI

```sh
# Parse an address
mailwoman parse "123 Main St, Springfield, IL 62701"

# Parse with explicit locale
mailwoman parse "10 Rue de la Paix, 75002 Paris" --locale fr-FR

# Geocode an address (requires @mailwoman/resolver-wof-sqlite)
mailwoman geocode "1600 Amphitheatre Pkwy, Mountain View, CA 94043"

# Entity resolution (dedup / cross-dataset matching)
mailwoman registry --sources config.json --out entities.geojson

# Interactive TUI
mailwoman parse --tui

# Diagnose the install — what works, what's missing, and the one command to fix each gap
mailwoman doctor          # human-readable checklist (exit 1 if a core check fails)
mailwoman doctor --json   # machine-readable { checks: [{ id, label, status, detail, fix?, core }], exitCode }
```

## Library API

`createParser` loads the en-US model and returns a parser that keeps it loaded. `parser.parse` runs
normalization, locale detection, kind classification, phrase grouping and token classification.
The caller owns the parser: `await using` releases the model when the scope ends, and a long-lived
service keeps one parser and calls `await parser[Symbol.asyncDispose]()` at shutdown. The package
holds zero parser of its own between calls.

```ts
import { createParser, decodeAsJSON, decodeAsTuples } from "mailwoman"

await using parser = await createParser()

const result = await parser.parse("350 5th Ave, New York, NY 10118")
```

`result` is a `PipelineResult`:

```ts
result.tree // the parsed address as a hierarchical AddressTree
result.kind // { kind: "structured_address" | "postcode_only" | "locality_only" | …, confidence }
result.locale // detected (or asserted) locale
result.queryShape // structural input priors
result.timing // per-stage wall-clock breakdown
```

Project the tree into the shape you need:

```ts
decodeAsJSON(result.tree)
// { region: "NY", locality: "New York", street: "5th",
//   house_number: "350", street_suffix: "Ave", postcode: "10118" }

decodeAsTuples(result.tree)
// [["house_number", "350"], ["street", "5th"], …]
```

The tree is hierarchical and records a calibrated confidence on each node:

```ts
for (const root of result.tree.roots) {
	console.log(`${root.tag}: "${root.value}" (${root.confidence.toFixed(2)})`)
	// region: "NY" (0.91) — locality, street, house_number, postcode nest beneath it
}
```

Confidence calibration ships with the weights: the parser applies the bundled
per-locale calibrator, so node confidences are calibrated probabilities (a `0.88` is
right about 88% of the time) rather than raw scores.

### Options

`createParser` options configure a parser, and per-call `PipelineOpts` tune a single parse.
The ones you'll reach for most:

```ts
import { createParser } from "mailwoman"

await using parser = await createParser({
	locale: "en-US", // the weights package of the primary model (the default)
	caseNormalization: "title-case", // title-case detected all-caps input before the model (the default)
})

await parser.parse("350 5TH AVE, NEW YORK, NY 10118", {
	locale: "en-US", // assert a locale instead of detecting it
	placerCountryUse: "filter", // confine resolution to a confidently-detected country (the default)
})
```

`await using` releases the parser's model when the block ends.

## Geocode addresses

Resolution turns parsed components into a source-prefixed `placeID` (`wof:<id>` for Who's On First records, or
`<source>:<id>` for synthetic ranges via `formatPlaceID` in `@mailwoman/core/resolver/synthetic-id-ranges`) and a
coordinate. It needs a gazetteer SQLite database — pull one with `mailwoman data pull candidate` or build one with
`mailwoman gazetteer build admin` + `mailwoman gazetteer build fts`. Administrative and postcode resolution returns
place centroids, and installed address-point or interpolation layers (`@mailwoman/resolver-wof-sqlite/address/keys/`)
resolve delivery-point and interpolated street coordinates.

```sh
# CLI — resolve while parsing, or geocode directly
mailwoman parse "350 5th Ave, New York, NY 10118" --resolve --resolve-db ./wof.sqlite
mailwoman geocode "1600 Amphitheatre Pkwy, Mountain View, CA 94043"
```

Programmatically, build a `WOFSQLitePlaceLookup` backend (from `@mailwoman/resolver-wof-sqlite`), pass it to
`createWOFResolver` (from `@mailwoman/resolver`), and hand the resolver to
`createRuntimePipeline({ classifier, resolver })` from `mailwoman/engine/runtime-pipeline`. The resolved
`result.tree` roots then hold a `placeID` and coordinate. For browser and Worker hosts, `mailwoman/browser-runtime`
provides release asset loading (`loadReleaseAssets`, defaulting to `WebNeuralWASMRunner` over `model.mwn1`, `GLX1`
binary lexicons, GB sector postcodes, and slim v7 FSTs) and the off-main-thread Parser Web Worker
(`mailwoman/browser-runtime/parser-worker/`). `mailwoman release hf` derives and publishes those four slim artifacts
automatically alongside `model.onnx`.
See [Data and locales](https://mailwoman.post/docs/reference/data-and-locales) for database prerequisites and
installation checks.

### Which place the coordinate comes from

When no place finer than an administrative centroid resolved, result assembly walks a ladder and takes the first rung that has a coordinate. That ladder **isn't fixed** — it leads with the postcode when the postcode is the finer thing, and with the locality otherwise:

```
GB unit / NL PC6 / CA urban LDU   →   postcode, locality, dependent_locality, region, country
Germany                            →   postcode, locality, dependent_locality, region, country
everything else                    →   locality, dependent_locality, postcode, region, country
```

Both routes to the first arm live in `@mailwoman/codex` and are read by `@mailwoman/resolver`'s `adminLadderForNodes`. The second arm is the #945 convention, adopted for France where one _code postal_ can span several communes.

The distinction is a fact about a country's **administrative** geography rather than its postal system, and code length doesn't predict it — France and Germany are both five digits and disagree. Germany's Gemeinden are large enough that Berlin is a single locality, so its PLZ is finer by a wide margin: on 2,997 OpenAddresses rows the coordinate p50 goes 5.84 km → 1.24 km, better on every percentile including p99, and the within-5-km population doubles.

Membership is earned by a full-panel measurement, never by a shape that looks tight. See [`@mailwoman/codex`](../codex) for the tier table and what each member measured.

## Points of interest and spatial queries

Beyond single-address parsing and geocoding, `mailwoman` exposes bounding-box place lookup, POI search, and epistemic POI spatial aggregation:

```sh
# List Who's On First places intersecting a bounding box (use = for negative longitudes)
mailwoman places --bbox=-0.2,51.45,0.05,51.55 --depth locality --format text

# Search venues in or near an anchor place
mailwoman poi "Chinese restaurants in London"

# Build the sealed poi-rollups.db sidecar for city, region, and country rankings
mailwoman gazetteer build poi rollups
```

Programmatically, `mailwoman/poi/aggregate` ranks cities, regions, or countries from `poi-rollups.db` and `admin-global-priority.db` with explicit observed lower bounds, peer category share, transcontinental provenance, and abductive coverage diagnostics:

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

For full walkthroughs, see [Rank and compare points of interest](https://mailwoman.post/docs/guides/aggregate-pois), [Find administrative places inside a bounding box](https://mailwoman.post/docs/guides/find-places-in-bbox), and [Use the Mailwoman MCP server](https://mailwoman.post/docs/guides/use-mcp).

## Architecture

Mailwoman's runtime pipeline is a staged coordinator:

```
normalize → query-shape → locale-hint → kind-classifier → phrase-grouper → classifier → decoder
```

Each stage is published as its own `@mailwoman/*` package. The `mailwoman`
package is the umbrella that wires them together as a single `npm install`.

## Packages

| Package                           | Role                                                                        |
| --------------------------------- | --------------------------------------------------------------------------- |
| `mailwoman`                       | CLI + `AddressParser` (you're here)                                         |
| `@mailwoman/core`                 | Types, pipeline coordinator, decoder, dictionaries                          |
| `@mailwoman/neural`               | SentencePiece tokenizer, ONNX Runtime (Node), and Rust WASM (`MWN1`) kernel |
| `@mailwoman/neural-weights-en-us` | Trained model bundle (en-US)                                                |
| `@mailwoman/neural-weights-fr-fr` | Trained model bundle (fr-FR)                                                |
| `@mailwoman/normalize`            | Stage 1: input preprocessing                                                |
| `@mailwoman/recognizer`           | Stage 1.5: structural evidence engine                                       |
| `@mailwoman/locale-hint`          | Stage 2: locale detection                                                   |
| `@mailwoman/kind-classifier`      | Stage 2.5: query kind classification                                        |
| `@mailwoman/phrase-grouper`       | Stage 2.7: phrase boundary discovery                                        |
| `@mailwoman/codex`                | Postal reference data                                                       |
| `@mailwoman/corpus`               | Corpus training pipeline                                                    |
| `@mailwoman/spatial`              | Spatial utilities                                                           |
| `@mailwoman/formatter`            | Address formatting + match key                                              |
| `@mailwoman/record`               | Record schema + normalizers                                                 |
| `@mailwoman/match`                | Block → score → cluster matcher                                             |
| `@mailwoman/address-id`           | Stable address primary key                                                  |
| `@mailwoman/entity-resolution`    | Entity resolution application                                               |

## Related

- [Documentation & blog](https://mailwoman.post)
- [What Mailwoman Is](https://mailwoman.post/product)
- [GitHub](https://github.com/sister-software/mailwoman)

## License

Dual-licensed: **[AGPL-3.0-only](https://www.gnu.org/licenses/AGPL-3.0.html)** for
open-source use, or a **commercial license** for closed-source use without the AGPL's
source-sharing obligation (contact `hello@sister.software`). Portions derived from
[Pelias Parser](https://github.com/pelias/parser) remain under MIT, and `@mailwoman/core`
bundles third-party reference data under its own terms — see
[THIRD_PARTY_NOTICES](https://github.com/sister-software/mailwoman/blob/main/THIRD_PARTY_NOTICES.md).
