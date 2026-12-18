# @mailwoman/entity-resolution

Deduplicate and link messy contact and organization datasets using resolved coordinates and structured identifiers. Ingest tabular rows, run the full block, score, and cluster pipeline with a calibrated scorer, and export canonical entities to GeoJSON or interactive maps.

## Install

```sh
npm install @mailwoman/entity-resolution
```

## Quick start

```ts
import { ingestRows, resolveEntities, toGeoJSON } from "@mailwoman/entity-resolution"

const records = await ingestRows(
	rows,
	{ organization: "Provider Name", address: ["Street Address", "City", "State", "ZIP"] },
	{ geocodeAddress }
)

const { entities, candidatePairs, droppedBlocks } = resolveEntities(records)
const featureCollection = toGeoJSON(entities)
```

Pass `geocodeAddress` to `ingestRows()` so coordinates are attached before blocking runs. `resolveEntities()` runs synchronously and skips un-geocoded entities when exporting with `toGeoJSON()`.

## Pipeline defaults

- **Geo-first blocking** — neighbor-expanded spatial grid cells combined with canonical address, phone, and email keys.
- **Calibrated scoring** — ships with a pre-trained gradient-boosted tree model (`DEDUP_GBT_MODEL`) on by default at its recommended logit threshold (`DEDUP_GBT_META.recommendedThreshold`), alongside label-free Fellegi-Sunter EM and term-frequency weighting.
- **Clusters and export** — single-linkage or average-linkage clustering, cross-dataset `reconcile()`, `toGeoJSON()`, and standalone MapLibre HTML via `toMapHTML()`.

## CLI usage

Run entity resolution from the [`mailwoman`](https://www.npmjs.com/package/mailwoman) CLI:

```sh
mailwoman registry run --sources config.json --out entities.geojson
mailwoman registry run --sources source-a.json --reconcile source-b.json
```

See the [record matching guide](https://mailwoman.post/guides/match-records), [`@mailwoman/match`](https://www.npmjs.com/package/@mailwoman/match), [`@mailwoman/record`](https://www.npmjs.com/package/@mailwoman/record), and [`@mailwoman/address-id`](https://www.npmjs.com/package/@mailwoman/address-id) for lower-level building blocks.

## License

Dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`. Commercial licensing waives AGPL source-sharing obligations — see [mailwoman.post/license](https://mailwoman.post/license).
