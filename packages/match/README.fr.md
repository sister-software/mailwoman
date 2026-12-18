<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-1d40bc?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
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
