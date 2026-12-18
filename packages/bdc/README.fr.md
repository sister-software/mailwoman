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

# @mailwoman/bdc

Interrogez les déclarations de disponibilité de la FCC Broadband Data Collection (BDC) par bloc de recensement ou cellule H3, examinez les paliers de débit des opérateurs et associez les déclarations à des indices physiques d'infrastructures de télécommunications.

## Installation

```sh
npm install @mailwoman/bdc
```

Nécessite Node.js `^24.22.3 || >=26.13.1`.

## Démarrage rapide

```ts
import { BroadbandTechnologyCode, filingLandscape, pluckBroadbandTechnologyCategoryFromCode } from "@mailwoman/bdc"
import { DatabaseClient } from "@mailwoman/sqlite/client"

using db = new DatabaseClient("/path/to/bdc.db", { readOnly: true })

const landscape = await filingLandscape(db, {
	geoids: ["360470504012000"],
})

console.log(landscape.vintage, landscape.surveyed_block_count, landscape.filings)
console.log(pluckBroadbandTechnologyCategoryFromCode(BroadbandTechnologyCode.OpticalCarrierFiber)) // "FIBER"
```

## Capacités

- **Synthèse des déclarations par bloc (`filingLandscape`, `geoidCellResolver`) :** Synthétise le nombre distinct de blocs par opérateur selon le code technologique et la tranche de débit descendant (`under-25`, `25-100`, `100-1000`, `gigabit`), tout en distinguant les blocs recensés des zones non recensées.
- **Éléments probants sur le haut débit (`plausibilityCheck`, `nearestInfrastructure`) :** Associe les synthèses de déclarations BDC aux k POI d'infrastructures télécoms les plus proches (`telecom_exchange`, `telecom_cabinet`, `data_center`, `tower_comms`) et renvoie une abstention lorsqu'aucune donnée d'enquête n'est disponible.
- **Intégration avec dossier (`bdcLayerReadings`, `bdcTechnologyLayer`) :** Convertit les déclarations câble et fibre au niveau du bloc en relevés de couche datés pour [`@mailwoman/dossier`](https://www.npmjs.com/package/@mailwoman/dossier).
- **Technologies FCC typées :** Exporte `BroadbandTechnologyCode`, `BroadbandTechnologyCategory` ainsi que des fonctions utilitaires de recherche par catégorie couvrant les codes DSL, câble, fibre, sans-fil fixe et satellite.
- **SDK de construction de base de données (`@mailwoman/bdc/sdk/*`) :** Télécharge, analyse et ingère les fichiers CSV de disponibilité de la FCC dans une couche SQLite scellée `bdc.db` indexée sur les GEOID de blocs de recensement à 15 chiffres et les cellules H3.

## Frontière avec CostQuest Fabric

La FCC BDC Fabric (qui associe les identifiants `location_id` de Broadband Serviceable Location à des points de bâtiment et des parcelles) est concédée sous licence par CostQuest Associates. Ce paquet n'ingère, ne distribue et ne dérive jamais de données de la Fabric. Chaque `location_id` stocké demeure une clé de jointure opaque que les utilisateurs disposant d'une licence Fabric peuvent joindre à leur propre copie, tandis que toute l'indexation spatiale intégrée opère à la granularité du bloc de recensement et de la cellule H3.

## Attribution des données

Les déclarations publiques de disponibilité de la FCC Broadband Data Collection sont des œuvres du gouvernement des États-Unis (Federal Communications Commission).

## Licence

Double licence `AGPL-3.0-only OR LicenseRef-Commercial`. La licence commerciale lève les obligations de partage du code source liées à l'AGPL — voir [mailwoman.post/license](https://mailwoman.post/license).
