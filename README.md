<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-1d40bc?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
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

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/static/img/mailwoman-seal-magenta.svg">
    <img src="docs/static/img/mailwoman-seal-navy.svg" alt="" width="96" height="96">
  </picture>
</p>

<h1 align="center">Mailwoman</h1>

<p align="center"><strong>A calibrated, retrieval-augmented postal-address parser.</strong></p>

<p align="center">
  <a href="https://www.npmjs.com/package/mailwoman"><img alt="npm version" src="https://img.shields.io/npm/v/mailwoman?color=ff00b0&label=npm"></a>
  <a href="https://github.com/sister-software/mailwoman/actions/workflows/test.yml"><img alt="Tests" src="https://img.shields.io/github/actions/workflow/status/sister-software/mailwoman/test.yml?branch=main&label=tests"></a>
  <a href="https://www.bestpractices.dev/projects/13577"><img alt="OpenSSF Best Practices" src="https://www.bestpractices.dev/projects/13577/badge"></a>
  <img alt="license" src="https://img.shields.io/npm/l/mailwoman?color=663399">
  <img alt="node version" src="https://img.shields.io/node/v/mailwoman?color=339933">
</p>

<p align="center">
  <a href="https://mailwoman.post/demo"><strong>Live demo</strong></a> ·
  <a href="https://mailwoman.post">Docs & blog</a> ·
  <a href="https://mailwoman.post/start">Getting started</a>
</p>

<p align="center">
  <img src="docs/static/img/readme-terminal.svg" alt="Terminal session: npx mailwoman parse turns a free-text address into structured JSON components" width="760">
</p>

Mailwoman turns free-text postal addresses into structured components (house number,
street, locality, region, postcode, country) and resolves them to coordinates against an
open gazetteer. It is a small transformer encoder (~30M params) that performs BIO token
classification over a 33-label schema. It **isn't** an LLM, and no part of it is
generative. It performs conventional entity recognition. That method suits short, structured strings.

It runs in Node.js and the browser, without Elasticsearch or a multi-gigabyte libpostal
install. The model is about 30 MB. It resolves coordinates from a SQLite gazetteer at the finest
tier available: admin, postcode, street, or rooftop (US and French national registers).

```sh
npx mailwoman parse "1600 Amphitheatre Parkway, Mountain View, CA 94043"
```

## Installation

```sh npm2yarn
npm install mailwoman
```

That installs the CLI, the neural runtime, and the US-English model weights. For French
addresses, add `@mailwoman/neural-weights-fr-fr`. For coordinate resolution, add
`@mailwoman/resolver-wof-sqlite`.

> [!IMPORTANT]
> Requires Node.js ≥ 24.18.0.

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
[`@mailwoman/annotations`](./annotations) composes that block. A hosted Photon-compatible
endpoint is live for evaluation:

```sh
curl "https://photon.mailwoman.post/api?q=berlin&limit=3"
```

OpenAPI 3.1 specifications for all three ship in each package and at
[mailwoman.post/openapi](https://mailwoman.post/openapi/photon.yaml).

## How it compares

This table compares what each system needs to run. It doesn't compare accuracy. Mailwoman
began as a fork of Pelias Parser and ships wire-compatible drop-ins for the other three.

|                               | Mailwoman                       | libpostal          | Nominatim                  | Photon                         |
| ----------------------------- | ------------------------------- | ------------------ | -------------------------- | ------------------------------ |
| Footprint                     | ~30 MB model + SQLite gazetteer | multi-GB data blob | PostgreSQL + planet import | Elasticsearch/OpenSearch index |
| Runs in the browser           | Yes (WebGPU / WASM)             | No                 | No                         | No                             |
| Parse → labeled components    | Yes, with calibrated confidence | Yes                | —                          | —                              |
| Forward + reverse geocoding   | Yes (Who's On First gazetteer)  | No (parse only)    | Yes                        | Yes                            |
| Autocomplete / type-ahead     | Yes (Photon-compatible API)     | No                 | No                         | Yes                            |
| Annotations (tz, currency, …) | Yes, OpenCage-style block       | No                 | No                         | No                             |

## How it works

The work splits into two parts:

- **The model learns the grammar.** A sequence labeler trained from scratch on a diverse
  corpus of real and synthetic addresses decides which span is a street, a locality, or a
  postcode.
- **The gazetteer supplies place knowledge.** A provenance-tracked Who's On First database
  resolves parsed components to real-world places and coordinates.

Gazetteer knowledge reaches the model at inference as _soft input features_ (anchors). The
features inform the model's decision and never override it. If you know RAG from the LLM
world, this is RAG for token classification. The confidence numbers the parser returns are
calibrated probabilities. When it reports `0.88`, it is right about 88%
of the time.

For the longer version, read [What Mailwoman
Is](https://mailwoman.post/product).

## Locale coverage

A locale appears here only when a coordinate-graded eval backs it.

| Tier                                 | Locales                                                | What backs the claim                                                                                         |
| ------------------------------------ | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| **1 — first-class, floor-enforced**  | US, FR                                                 | Per-tag eval floors block every release. FR coordinate panel (n=3000): 100% resolve, resolved-p90 6.6 km     |
| **2 — trained + coordinate-paneled** | IT, PT, PL, AT, CZ, DE, AU, BE, ES, NL, CH, HR, DK, FI | Per-locale coordinate panels (n=1000 each), resolved-p90 ≤ 10 km across the set, and NL resolved-p50 0.05 km |
| **3 — trained, thinly measured**     | NO, SE                                                 | Coordinate panels exist, and remaining error modes are still under review.                                   |

The [browser demo](https://mailwoman.post/demo) covers the same locales. Per-country measurements
live in the [scope declaration](./docs/engineering/SCOPE.mdx) and [evaluation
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

## Beyond parse + geocode

`mailwoman` is the main entry point to the `@mailwoman/*` toolkit. Additional packages cover:

| Package                                               | What it does                                                                                |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| [`@mailwoman/match`](./match)                         | Geocode-first record matcher: block → score → cluster (Fellegi-Sunter)                      |
| [`@mailwoman/entity-resolution`](./entity-resolution) | Resolve messy address records to geocoded entities, export GeoJSON                          |
| [`@mailwoman/address-id`](./address-id)               | Stable address primary key (`<state>.<H3-cell>.<hash>`) for joins + dedup                   |
| [`@mailwoman/annotations`](./annotations)             | The OpenCage-style annotation composer behind the drop-in servers                           |
| [`@mailwoman/timezone-lookup`](./timezone-lookup)     | Coordinate → IANA timezone (point-in-polygon, `node:sqlite`)                                |
| [`@mailwoman/un-locode-lookup`](./un-locode-lookup)   | Place → UN/LOCODE trade-location codes                                                      |
| [`@mailwoman/nuts-lookup`](./nuts-lookup)             | EU coordinate → NUTS statistical regions                                                    |
| [`@mailwoman/codex`](./codex)                         | Postal address formatter (components → a per-country string) + the reference data behind it |
| [`@mailwoman/mcp`](./packages/mcp)                    | MCP server exposing parse/geocode/POI-search/OverpassQL-export to agents over stdio         |
| [`@mailwoman/poi-taxonomy`](./poi-taxonomy)           | Category lexicon behind POI-query detection: Overture taxonomy snapshot + synonym table     |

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
`@mailwoman/*` workspaces that compose it. Start with [`AGENTS.md`](./AGENTS.md) for the
orientation map (workspaces, where to read next, the release pipeline) and
[`docs/records/plan/`](./docs/records/plan/) for the design record.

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
