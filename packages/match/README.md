# @mailwoman/match

Match and deduplicate records across messy datasets with composable **block, score, and cluster** primitives. Compare resolved coordinates alongside names and identifiers so records at the same place link even when their address strings diverge.

## Install

```sh
npm install @mailwoman/match
```

## Quick start

```ts
import {
	DEFAULT_DISTANCE_LEVELS,
	block,
	cluster,
	distanceComparison,
	exactKey,
	geoCellKey,
	scorePair,
	similarityComparison,
} from "@mailwoman/match"

const { pairs } = block(records, [geoCellKey((r) => r.coordinate), exactKey((r) => r.postalCode)])

const model = {
	lambda: 0.01,
	comparisons: [
		distanceComparison({ name: "distance", extract: (r) => r.coordinate, levels: DEFAULT_DISTANCE_LEVELS }),
		similarityComparison({
			name: "name",
			extract: (r) => r.name,
			levels: [
				{ label: "exact", minSimilarity: 1, m: 0.8, u: 0.01 },
				{ label: "high", minSimilarity: 0.88, m: 0.15, u: 0.03 },
				{ label: "different", minSimilarity: 0, m: 0.05, u: 0.96 },
			],
		}),
	],
}

const links = pairs.map(([a, b]) => ({ a, b, weight: scorePair(model, a, b).weight }))
const groups = cluster(records, links, { threshold: 2, linkage: "average" })
```

## Pipeline stages

- **Block** — `block()`, `geoCellKey()`, `exactKey()`, and `conjunction()` generate deduplicated candidate pairs while surfacing oversized blocks via `droppedBlocks`.
- **Score** — `scorePair()`, `decide()`, `jaroWinkler()`, `nameSimilarity()`, `distanceComparison()`, and `spatialComparison()` compute per-field Fellegi-Sunter log-likelihood weights and match probabilities.
- **Label-free calibration** — `estimateParameters()` fits `m`/`u` weights with expectation-maximization, and `buildTermFrequencyTable()` + `withTermFrequency()` up-weight rare values automatically.
- **Cluster and learned models** — `cluster()` supports union-find (`"single"`) and `"average"` linkage, `representative()` picks a canonical record, and `trainGBT()` + `gbtScore()` provide lightweight gradient-boosted trees.

For a turnkey CSV-to-GeoJSON pipeline built on these primitives, use [`@mailwoman/entity-resolution`](https://www.npmjs.com/package/@mailwoman/entity-resolution). Pair with [`@mailwoman/address-id`](https://www.npmjs.com/package/@mailwoman/address-id) for deterministic exact-match joins and [`@mailwoman/record`](https://www.npmjs.com/package/@mailwoman/record) for field normalizers.

## License

Dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`. Commercial licensing waives AGPL source-sharing obligations — see [mailwoman.post/license](https://mailwoman.post/license).
