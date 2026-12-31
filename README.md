<p align="center">
  <a href="./README.md"><img src="docs/static/img/badges/lang-en-active.svg" alt="English"></a>
  <a href="./README.de.md"><img src="docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/static/img/mailwoman-seal-magenta.svg">
    <img src="docs/static/img/mailwoman-seal-navy.svg" alt="" width="96" height="96">
  </picture>
</p>

<h1 align="center">Mailwoman</h1>

<p align="center"><strong>Parse, geocode, and match addresses—entirely offline.</strong></p>

<p align="center">
  <a href="https://www.npmjs.com/package/mailwoman"><img alt="npm version" src="https://img.shields.io/npm/v/mailwoman?color=ff00b0&label=npm"></a>
  <a href="https://github.com/sister-software/mailwoman/actions/workflows/test.yml"><img alt="Tests" src="https://img.shields.io/github/actions/workflow/status/sister-software/mailwoman/test.yml?branch=main&label=tests"></a>
  <a href="https://www.bestpractices.dev/projects/13577"><img alt="OpenSSF Best Practices" src="https://www.bestpractices.dev/projects/13577/badge"></a>
  <img alt="license" src="https://img.shields.io/npm/l/mailwoman?color=663399">
  <img alt="node version" src="https://img.shields.io/node/v/mailwoman?color=339933">
</p>

<p align="center">
  <a href="https://mailwoman.post/demo"><strong>Live demo</strong></a> ·
  <a href="https://mailwoman.post/developers">Developers</a> ·
  <a href="https://mailwoman.post/start">Getting started</a> ·
  <a href="https://mailwoman.post/pricing">Pricing</a>
</p>

<p align="center">
  <img src="docs/static/img/readme-terminal.svg" alt="Terminal session: npx mailwoman parse turns a free-text address into structured JSON components" width="760">
</p>

Mailwoman is an offline address intelligence platform for multilingual parsing, geocoding,
and record matching. It turns unstructured international addresses into structured fields
(house number, unit, street, locality, region, postcode, country), resolves coordinates down
to rooftops and building entrances where national or private registers provide them, and
matches duplicate address records inside your own infrastructure—with no per-lookup fees and
no third-party APIs.

A single npm package bundles the ~22 MiB quantized global model covering 215+ regions in
Latin and CJK scripts. It runs locally in Node.js, isolated containers, and browsers
(via a ~122 KiB Rust WebAssembly SIMD kernel loading the ~22 MiB model), with full-planet
geocoding over local SQLite data layers in under 1 GB of RAM—without 128 GB search clusters
or multi-gigabyte libpostal installs.

```sh
npx mailwoman parse "1600 Amphitheatre Parkway, Mountain View, CA 94043"
```

## Built for your team

- **Logistics and operations managers:** Reduce failed deliveries before routing starts. Pull
  business names, apartment units, and driver notes out of messy shipping lines, flag PO
  boxes and low-precision fallbacks before dispatch, mount private depot tables locally, and
  geocode daily manifests with no per-stop charges.
- **Executive and security leaders:** Replace unpredictable per-lookup geocoding bills,
  30-day coordinate delete clauses, and external customer-data subprocessors with one flat
  per-company license. Keep enriched coordinates permanently in your own warehouses with
  zero outbound customer traffic.
- **Public service providers:** Audit municipal and national address registers offline,
  publish incremental change feeds, serve standard OGC GIS endpoints inside isolated
  networks, and document dataset licensing automatically without sending citizen records to
  external clouds.
- **Developers working with address data:** Ship one lightweight stack (~22 MiB model and
  sub-1 GB RAM SQLite data layers) across Node.js, Cloudflare Workers, or browsers, match
  duplicate records locally, or point existing Nominatim, Photon, and libpostal clients at
  drop-in local HTTP servers.

## Installation

```sh npm2yarn
npm install mailwoman
```

That installs the CLI, the neural runtime, and the ~22 MiB global model covering Latin and
CJK scripts. For coordinate resolution, add `@mailwoman/resolver-wof-sqlite` and pull local
geographic data layers with `mailwoman data pull`.

> [!IMPORTANT]
> Requires Node.js `^24.24 || >=26.15.1`.

## CLI

```sh
# Parse an address into components
mailwoman parse "350 5th Ave, New York, NY 10118"

# Other output formats
mailwoman parse "350 5th Ave, New York, NY 10118" --format tuple   # or: xml, outline

# Resolve components to a Who's On First place + coordinate (needs a gazetteer DB)
mailwoman parse "350 5th Ave, New York, NY 10118" --resolve --resolve-db ./wof.sqlite

# Geocode (admin/postcode coordinate)
mailwoman geocode "1600 Amphitheatre Pkwy, Mountain View, CA 94043"
```

## Library

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser()

const { tree } = await parser.parse("1600 Amphitheatre Parkway, Mountain View, CA 94043")
console.log(decodeAsJSON(tree))
// { region: "CA", locality: "Mountain View", street: "Amphitheatre",
//   house_number: "1600", street_suffix: "Parkway", postcode: "94043" }
```

The [`mailwoman` package README](./packages/mailwoman/README.md) describes the package's
library and CLI usage. The [first parse](https://mailwoman.post/start) shows an executed
parser call, and the [library reference](https://mailwoman.post/reference/library) lists
the published interfaces.

## Drop-in servers

If you already run a geocoding stack, three HTTP servers speak the wire formats your clients
use today. They need neither PostgreSQL, Elasticsearch, nor an `osm2pgsql` import:

| Package                                        | Speaks                                                | Start it                         |
| ---------------------------------------------- | ----------------------------------------------------- | -------------------------------- |
| [`@mailwoman/nominatim`](./packages/nominatim) | Nominatim — `/search`, `/reverse`, `/status`          | `npx @mailwoman/nominatim serve` |
| [`@mailwoman/photon`](./packages/photon)       | Photon autocomplete — `/api`, `/reverse` (GeoJSON)    | `npx @mailwoman/photon serve`    |
| [`@mailwoman/libpostal`](./packages/libpostal) | libpostal — `/parse`, `/expand` (no gazetteer needed) | `npx @mailwoman/libpostal serve` |

Point geopy's `Nominatim(domain="localhost:8080")` at the first one, and forward and reverse
geocoding keep working. The API returns an OpenCage-style `annotations` block with the
IANA timezone, UN/LOCODE, EU NUTS codes, coordinate formats, sun times, and currency.
[`@mailwoman/annotations`](./packages/annotations) composes that block. A hosted Photon-compatible
endpoint is live for evaluation:

```sh
curl "https://photon.mailwoman.post/api?q=berlin&limit=3"
```

OpenAPI 3.1 specifications for all three ship in each package and at
[mailwoman.post/openapi](https://mailwoman.post/openapi/photon.json).

## How it compares

This table compares what each system needs to run. It doesn't compare accuracy. Mailwoman
began as a fork of Pelias Parser and ships wire-compatible drop-ins for the other three.

|                               | Mailwoman                                           | libpostal          | Nominatim                  | Photon                         |
| ----------------------------- | --------------------------------------------------- | ------------------ | -------------------------- | ------------------------------ |
| Footprint                     | ~22 MiB model + SQLite gazetteer                    | multi-GB data blob | PostgreSQL + planet import | Elasticsearch/OpenSearch index |
| Runs in the browser           | Yes (WASM)                                          | No                 | No                         | No                             |
| Parse → labeled components    | Yes, with node scores (opt-in isotonic calibration) | Yes                | —                          | —                              |
| Forward + reverse geocoding   | Yes (Who's On First gazetteer)                      | No (parse only)    | Yes                        | Yes                            |
| Autocomplete / type-ahead     | Yes (Photon-compatible API)                         | No                 | No                         | Yes                            |
| Annotations (tz, currency, …) | Yes, OpenCage-style block                           | No                 | No                         | No                             |

## How it works

The work splits into two parts:

- **The model learns address grammar.** A deterministic 22.6M-parameter byte-stem
  transformer (~22 MiB int8) runs BIO token classification over a 49-label postal schema to
  label streets, units, localities, and postcodes without generative hallucinations.
- **The gazetteer supplies place knowledge.** A provenance-tracked Who's On First SQLite
  database resolves parsed components to real-world places and coordinates.

Gazetteer knowledge reaches the model at inference as _soft input features_ (anchors). The
features inform the model's decision and never override it. If you know RAG from the LLM
world, this is RAG for token classification. Each parsed component records a raw label score
from the neural decoder, and an opt-in isotonic calibration table (`createCalibrator`) can map
raw scores to observed label frequencies for a matching model version. The default Node.js
parser applies no calibration table (see [What a confidence score can tell
you](https://mailwoman.post/explanation/confidence-and-limits)).

For the longer version, read [What Mailwoman
Is](https://mailwoman.post/product).

## Locale coverage

The unified global byte-stem model handles both Latin and CJK scripts in one 49-label head.
Support targets are declared in [`packages/codex/lib/support/targets.json`](./packages/codex/lib/support/targets.json),
where every listed country and script is backed by passing gauntlet cases and release checks:

| Support depth      | Countries (input scripts)                                                           | Evidence                                                                                                        |
| ------------------ | ----------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| **Address-point**  | US (`en-Latn`), FR (`fr-Latn`), NO (`nb-Latn`)                                      | Full pipeline gauntlet cases, national address-point registers, and held-out release requirements (`v25`/`v26`) |
| **Street**         | CA (`en-Latn`), IN (`en-Latn`), BR (`pt-Latn`), MX (`es-Latn`), ZA (`en-Latn`)      | Street-depth gauntlet cases and held-out country evaluation requirements                                        |
| **Locality**       | GB, NZ, DE, ES, IT, AT, AU, BE, CH, NL, PL, PT, SE, UY (Latin), plus US (`ja-Jpan`) | Locality-depth gauntlet cases, per-country coordinate panels, and held-out release requirements                 |
| **Postcode / CJK** | JP (`ja-Jpan`), plus unified byte-stem parsing and coordinate boards for KR and TW  | Postcode-depth JP gauntlet cases and 20,000-row JP, KR, and TW coordinate boards                                |

The [browser demo](https://mailwoman.post/demo) serves the same global model. Per-country measurements
and coverage details live in the [scope declaration](./docs/articles/reference/support.mdx) and [evaluation
reports](./docs/records/evals/).

## Points of interest and spatial queries, for agents

Not every query is an address. "Chinese restaurants in London" is an area search, and "which European countries have the most Chinese restaurants per capita?" is a comparative spatial aggregation. Mailwoman resolves individual venue searches against `poi.db` (a sealed Overture Places spatial layer) and answers city, region, and country rankings against `poi-rollups.db` (built beside `poi.db` with `mailwoman gazetteer build poi rollups`). Categories without a permissively licensed source, such as fire hydrants and post boxes, abstain intentionally instead of returning an empty result that looks like an answer.

[`@mailwoman/mcp`](./packages/mcp) exposes seven read-only default tools over stdio for Codex CLI, Claude Code, and other MCP clients: `mailwoman_parse`, `mailwoman_geocode`, `mailwoman_places_in_bbox`, `mailwoman_poi_search`, `mailwoman_poi_aggregate`, `mailwoman_overpass_export`, and `mailwoman_layer_manifest`. `mailwoman_poi_aggregate` reports observed lower-bound counts on a `source_present` basis, canonical Who's On First population denominators, peer category share (`chinese_restaurant / restaurant`), explicit transcontinental membership metadata, and structured abductive hypotheses (`fact`, `deduction`, `estimate`, `hypothesis`) whenever uneven coverage or taxonomy granularity may distort rankings.

```sh
# Search individual venues in or near a place
mailwoman poi "gas station near Springfield, IL" --db poi.db

# List administrative places intersecting a WGS-84 bounding box
mailwoman places --bbox=-0.2,51.45,0.05,51.55 --depth locality --format text

# Build the sealed poi-rollups.db sidecar for multi-city and multi-country rankings
mailwoman gazetteer build poi rollups
```

See the [MCP setup guide](https://mailwoman.post/guides/use-mcp), the [POI ranking and aggregation guide](https://mailwoman.post/guides/aggregate-pois), and the [bounding-box places guide](https://mailwoman.post/guides/find-places-in-bbox).

## Record matching, enrichment, and ecosystem packages

`mailwoman` is the main entry point to the `@mailwoman/*` address intelligence toolkit.
Additional packages cover record matching, formatting, geographic enrichment, and agent
tooling:

| Package                                                        | What it does                                                                                |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| [`@mailwoman/match`](./packages/match)                         | Geocode-first record matcher: block → score → cluster (Fellegi-Sunter)                      |
| [`@mailwoman/entity-resolution`](./packages/entity-resolution) | Resolve messy address records to geocoded entities, export GeoJSON                          |
| [`@mailwoman/address-id`](./packages/address-id)               | Stable address primary key (`<state>.<H3-cell>.<hash>`) for joins + dedup                   |
| [`@mailwoman/annotations`](./packages/annotations)             | The OpenCage-style annotation composer behind the drop-in servers                           |
| [`@mailwoman/timezone-lookup`](./packages/timezone-lookup)     | Coordinate → IANA timezone (point-in-polygon, `node:sqlite`)                                |
| [`@mailwoman/un-locode-lookup`](./packages/un-locode-lookup)   | Place → UN/LOCODE trade-location codes                                                      |
| [`@mailwoman/nuts-lookup`](./packages/nuts-lookup)             | EU coordinate → NUTS statistical regions                                                    |
| [`@mailwoman/codex`](./packages/codex)                         | Postal address formatter (components → a per-country string) + the reference data behind it |
| [`@mailwoman/mcp`](./packages/mcp)                             | MCP server exposing parse/geocode/POI-search/OverpassQL-export to agents over stdio         |
| [`@mailwoman/poi-taxonomy`](./packages/poi-taxonomy)           | Category lexicon behind POI-query detection: Overture taxonomy snapshot + synonym table     |

## License

Mailwoman is dual-licensed:

- **[AGPL-3.0-only](https://www.gnu.org/licenses/AGPL-3.0.html)** for open-source use. You
  may use, modify, and redistribute the software, but you must share your modifications and,
  for network services, your source.
- **A commercial license** for closed-source/commercial use without the AGPL's source-sharing
  obligation. Contact `hello@sister.software`.

Release notes live on the [GitHub releases page](https://github.com/sister-software/mailwoman/releases).
An official EU source mirror is hosted on [openCode](https://gitlab.opencode.de/sister-software/mailwoman),
and pretrained model weights are published on [Hugging Face](https://huggingface.co/sister-software).
Mailwoman is also listed in the [Interoperable Europe OSS Catalogue](https://interoperable-europe.ec.europa.eu/eu-oss-catalogue/solutions/mailwoman)
and documented on the [OpenStreetMap Wiki](https://wiki.openstreetmap.org/wiki/Mailwoman).

The [privacy policy](https://mailwoman.post/privacy)
states what we do and do not collect. Funders and sponsors can read our machine-readable
[funding.json](https://mailwoman.post/funding.json).
See [Community Guidelines](https://mailwoman.post/community-guidelines),
[Data Extraction Guidelines](https://mailwoman.post/data-extraction-guidelines),
[Copyright Takedown](https://mailwoman.post/copyright-takedown), and
[Data Takedown](https://mailwoman.post/data-takedown) for governance and takedown procedures.
Report security vulnerabilities privately per [`SECURITY.md`](./SECURITY.md).

Portions of Mailwoman derived from [Pelias Parser](https://github.com/pelias/parser) remain
under the MIT license, and Mailwoman bundles third-party data under its own terms. See
[`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md) for the full attribution list.

---

## Mailwoman development

> [!NOTE]
> **This section is for working _on_ Mailwoman in this repository.** If you only want to
> _use_ Mailwoman, the published packages above are all you need. You do not need to clone
> the repo, build anything, or read further.

Mailwoman is a Yarn 4 monorepo: one root package (`mailwoman`) plus the scoped
`@mailwoman/*` workspaces that compose it. Start with [`CONTRIBUTING.md`](./CONTRIBUTING.md) for the
orientation map (workspaces, where to read next, the release pipeline) and
[`docs/articles/`](./docs/articles/) for the design record.

```sh
git clone https://github.com/sister-software/mailwoman.git
cd mailwoman
yarn install
yarn compile        # tsc -b across all workspaces
yarn test           # vitest (runs from source, no precompile)
```

### The legacy rule engine

Mailwoman began as a TypeScript fork of [Pelias Parser](https://github.com/pelias/parser), a
rule-based engine: a tokenizer, a set of dictionary/pattern classifiers, and an
`ExclusiveCartesianSolver` that enumerated consistent solutions. As the neural sequence
labeler matured into the primary parse path, the rule engine was retired, and v7.0.0 deleted it
from the tree (`@mailwoman/classifiers` and the `@mailwoman/core/{solver,classification}`
implementation). The last standalone release is the frozen `@mailwoman/classifiers@6.x`.
Consumers of the published package use only the neural pipeline.

### Contributions

Fork and open a pull request against `main` on a feature branch. Please include unit tests.
The model-work runbook (which evals a change must pass, how to add a training-data subset) is
[`docs/engineering/CONTRIBUTING_MODEL_WORK.mdx`](./docs/engineering/CONTRIBUTING_MODEL_WORK.mdx).

## Acknowledgements

This project stands on the work of the Pelias community, OpenStreetMap, Who's On First,
OpenAddresses, and the wider open-geo ecosystem. See
[`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md).
