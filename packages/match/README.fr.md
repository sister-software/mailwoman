<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-active.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/match

Rapprochez et dédupliquez des enregistrements issus de jeux de données hétérogènes grâce à des primitives composables de **blocage, notation et regroupement**. Comparez les coordonnées résolues avec les noms et les identifiants afin que les enregistrements situés au même endroit soient reliés même lorsque leurs chaînes d'adresse divergent.

## Installation

```sh
npm install @mailwoman/match
```

## Démarrage rapide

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

## Étapes du pipeline

- **Blocage** — `block()`, `geoCellKey()`, `exactKey()` et `conjunction()` génèrent des paires candidates dédupliquées tout en signalant les blocs surdimensionnés via `droppedBlocks`.
- **Notation** — `scorePair()`, `decide()`, `jaroWinkler()`, `nameSimilarity()`, `distanceComparison()` et `spatialComparison()` calculent des poids de log-vraisemblance Fellegi-Sunter par champ ainsi que les probabilités de correspondance.
- **Calibration sans étiquettes** — `estimateParameters()` ajuste les poids `m`/`u` par algorithme espérance-maximisation (EM), et `buildTermFrequencyTable()` + `withTermFrequency()` augmentent automatiquement le poids des valeurs rares.
- **Regroupement et modèles appris** — `cluster()` prend en charge union-find (`"single"`) et le lien moyen (`"average"`), `representative()` sélectionne un enregistrement canonique, et `trainGBT()` + `gbtScore()` fournissent des arbres boostés par gradient légers.

Pour un pipeline clé en main CSV vers GeoJSON bâti sur ces primitives, utilisez [`@mailwoman/entity-resolution`](https://www.npmjs.com/package/@mailwoman/entity-resolution). Associez-le à [`@mailwoman/address-id`](https://www.npmjs.com/package/@mailwoman/address-id) pour les jointures déterministes par correspondance exacte et à [`@mailwoman/record`](https://www.npmjs.com/package/@mailwoman/record) pour les normalisateurs de champs.

## Licence

Double licence sous `AGPL-3.0-only OR LicenseRef-Commercial`. La licence commerciale lève les obligations de partage du code source de l'AGPL — voir [mailwoman.post/license](https://mailwoman.post/license).
