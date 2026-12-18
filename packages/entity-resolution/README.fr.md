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

# @mailwoman/entity-resolution

Dédupliquez et reliez des jeux de données hétérogènes de contacts et d'organisations à l'aide de coordonnées résolues et d'identifiants structurés. Ingérez des lignes tabulaires, exécutez le pipeline complet de blocage, notation et regroupement avec un modèle de notation calibré, et exportez les entités canoniques vers GeoJSON ou des cartes interactives.

## Installation

```sh
npm install @mailwoman/entity-resolution
```

## Démarrage rapide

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

Passez `geocodeAddress` à `ingestRows()` afin que les coordonnées soient attachées avant le blocage. `resolveEntities()` s'exécute de manière synchrone et ignore les entités non géocodées lors de l'export avec `toGeoJSON()`.

## Valeurs par défaut du pipeline

- **Blocage géographique en priorité** — cellules de grille spatiale étendues aux voisines combinées à des clés canoniques d'adresse, de téléphone et d'e-mail.
- **Notation calibrée** — embarque par défaut un modèle pré-entraîné d'arbres boostés par gradient (`DEDUP_GBT_MODEL`) activé à son seuil logit recommandé (`DEDUP_GBT_META.recommendedThreshold`), accompagné de Fellegi-Sunter EM sans étiquettes et de la pondération par fréquence des termes.
- **Groupes et export** — regroupement à lien simple ou lien moyen, `reconcile()` entre jeux de données, `toGeoJSON()` et page HTML MapLibre autonome via `toMapHTML()`.

## Utilisation en CLI

Exécutez la résolution d'entités depuis la CLI [`mailwoman`](https://www.npmjs.com/package/mailwoman) :

```sh
mailwoman registry run --sources config.json --out entities.geojson
mailwoman registry run --sources source-a.json --reconcile source-b.json
```

Consultez le [guide de rapprochement d'enregistrements](https://mailwoman.post/guides/match-records), [`@mailwoman/match`](https://www.npmjs.com/package/@mailwoman/match), [`@mailwoman/record`](https://www.npmjs.com/package/@mailwoman/record) et [`@mailwoman/address-id`](https://www.npmjs.com/package/@mailwoman/address-id) pour les briques de plus bas niveau.

## Licence

Double licence sous `AGPL-3.0-only OR LicenseRef-Commercial`. La licence commerciale lève les obligations de partage du code source de l'AGPL — voir [mailwoman.post/license](https://mailwoman.post/license).
