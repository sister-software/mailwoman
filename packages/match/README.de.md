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

# @mailwoman/match

Gleichen Sie Datensätze aus heterogenen Datenbeständen mit zusammensetzbaren Primitiven für **Blocking, Scoring und Clustering** ab und deduplizieren Sie sie. Vergleichen Sie aufgelöste Koordinaten zusammen mit Namen und Kennungen, sodass Datensätze am selben Ort auch dann verknüpft werden, wenn ihre Adresszeichenketten voneinander abweichen.

## Installation

```sh
npm install @mailwoman/match
```

## Schnellstart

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

## Pipeline-Phasen

- **Blocking** — `block()`, `geoCellKey()`, `exactKey()` und `conjunction()` erzeugen deduplizierte Kandidatenpaare und melden übergroße Blöcke über `droppedBlocks`.
- **Scoring** — `scorePair()`, `decide()`, `jaroWinkler()`, `nameSimilarity()`, `distanceComparison()` und `spatialComparison()` berechnen feldspezifische Fellegi-Sunter-Log-Likelihood-Gewichte und Übereinstimmungswahrscheinlichkeiten.
- **Kalibrierung ohne Labels** — `estimateParameters()` schätzt `m`/`u`-Gewichte mittels Expectation-Maximization, und `buildTermFrequencyTable()` + `withTermFrequency()` gewichten seltene Werte automatisch höher.
- **Clustering und gelernte Modelle** — `cluster()` unterstützt Union-Find (`"single"`) und `"average"`-Linkage, `representative()` wählt einen kanonischen Datensatz aus, und `trainGBT()` + `gbtScore()` stellen leichtgewichtige Gradient-Boosted-Trees bereit.

Für eine schlüsselfertige CSV-zu-GeoJSON-Pipeline auf Basis dieser Primitive verwenden Sie [`@mailwoman/entity-resolution`](https://www.npmjs.com/package/@mailwoman/entity-resolution). Kombinieren Sie das Paket mit [`@mailwoman/address-id`](https://www.npmjs.com/package/@mailwoman/address-id) für deterministische Exact-Match-Joins und mit [`@mailwoman/record`](https://www.npmjs.com/package/@mailwoman/record) für Feldnormalisierer.

## Lizenz

Doppellizenziert unter `AGPL-3.0-only OR LicenseRef-Commercial`. Eine kommerzielle Lizenz hebt die AGPL-Pflicht zur Offenlegung des Quellcodes auf — siehe [mailwoman.post/license](https://mailwoman.post/license).
