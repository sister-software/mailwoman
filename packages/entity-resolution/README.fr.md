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
