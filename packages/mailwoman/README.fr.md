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

# mailwoman

<p>
  <a href="https://www.npmjs.com/package/mailwoman"><img alt="version npm" src="https://img.shields.io/npm/v/mailwoman?color=ff00b0&label=npm"></a>
  <a href="https://github.com/sister-software/mailwoman/actions/workflows/test.yml"><img alt="Tests" src="https://img.shields.io/github/actions/workflow/status/sister-software/mailwoman/test.yml?branch=main&label=tests"></a>
  <a href="https://www.bestpractices.dev/projects/13577"><img alt="OpenSSF Best Practices" src="https://www.bestpractices.dev/projects/13577/badge"></a>
  <img alt="licence" src="https://img.shields.io/npm/l/mailwoman?color=663399">
  <img alt="version Node" src="https://img.shields.io/node/v/mailwoman?color=339933">
</p>

Analysez, géocodez et rapprochez des adresses internationales hors ligne dans Node.js, en conteneurs et dans les navigateurs.

`mailwoman` s'installe en un seul `npm install` avec une CLI, une bibliothèque TypeScript et le modèle neuronal mondial de ~22 MiB couvrant plus de 215 régions en écritures latines et CJK. Associez-le à des couches de données SQLite locales pour un géocodage planète entière dans moins de 1 GB de RAM, à `@mailwoman/match` et `@mailwoman/entity-resolution` pour le rapprochement d'enregistrements par composant, ou à des serveurs prêts à l'emploi Nominatim, Photon, libpostal et OGC API.

## Démarrage rapide

```sh
npx mailwoman parse "1600 Amphitheatre Parkway, Mountain View, CA 94043"
```

```sh
npm install mailwoman
```

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser()

const { tree } = await parser.parse("1600 Amphitheatre Parkway, Mountain View, CA 94043")
console.log(decodeAsJSON(tree))
// {
//   house_number: "1600",
//   street: "Amphitheatre",
//   street_suffix: "Parkway",
//   locality: "Mountain View",
//   region: "CA",
//   postcode: "94043"
// }
```

Nécessite Node.js 24+ (`^24.24 || >=26.15.1`).

## Fonctionnement

Mailwoman sépare la compréhension des adresses en deux volets distincts :

- **Un encodeur neuronal compact apprend la grammaire.** Un transformer byte-stem de 22,6 millions de paramètres exécute une classification BIO par token sur un schéma postal à 49 étiquettes. Il est non génératif, déterministe et rapide sur CPU.
- **Un référentiel géographique local connaît la géographie.** Une base SQLite Who's On First à provenance suivie résout les composants analysés en lieux réels et en coordonnées.

Les connaissances géographiques interviennent lors de l'inférence sous forme d'ancres d'entrée souples — elles guident la classification sans supplanter le modèle. Chaque nœud analysé enregistre un score de confiance du décodeur, et une table de calibration isotonique optionnelle permet de convertir les scores bruts en fréquences observées pour une version de modèle correspondante.

## CLI

```sh
# Analyser une adresse
mailwoman parse "123 Main St, Springfield, IL 62701"

# Analyser avec une locale explicite
mailwoman parse "10 Rue de la Paix, 75002 Paris" --locale fr-FR

# Télécharger le référentiel mondial des lieux et géocoder localement
mailwoman data pull places
mailwoman geocode "1600 Amphitheatre Pkwy, Mountain View, CA 94043"

# Lister les lieux administratifs dans une emprise
mailwoman places --bbox=-0.2,51.45,0.05,51.55 --depth locality --format text

# Rechercher des points d'intérêt à proximité d'un lieu de référence
mailwoman poi "Chinese restaurants in London"

# Dédupliquer des enregistrements entre jeux de données
mailwoman registry run --sources config.json --out entities.geojson

# Vérifier votre installation locale et afficher les correctifs en une commande
mailwoman doctor
```

## API de la bibliothèque

`createParser` charge le modèle mondial embarqué une seule fois et le maintient actif d'un appel à l'autre. Libérez-le automatiquement avec `await using`, ou conservez une instance dans un serveur persistant et appelez `await parser[Symbol.asyncDispose]()` lors de l'arrêt.

```ts
import { createParser, decodeAsJSON, decodeAsTuples } from "mailwoman"

await using parser = await createParser({
	locale: "en-US",
	caseNormalization: "title-case",
})

const result = await parser.parse("350 5th Ave, New York, NY 10118", {
	locale: "en-US",
	placerCountryUse: "filter",
})

const json = decodeAsJSON(result.tree)
const tuples = decodeAsTuples(result.tree)

for (const root of result.tree.roots) {
	console.log(`${root.tag}: "${root.value}" (${root.confidence.toFixed(2)})`)
}
```

Chaque appel retourne un `PipelineResult` contenant :

- `tree` — `AddressTree` hiérarchique avec un score de confiance sur chaque nœud
- `kind` — type de requête détecté (`structured_address`, `postcode_only`, `locality_only`, …) et indice de confiance
- `locale` — locale détectée ou imposée
- `queryShape` — a priori structurels en entrée
- `timing` — détail des temps d'exécution par étape

## Géocodage d'adresses et couches spatiales

Téléchargez le référentiel mondial avec `mailwoman data pull places`, ou installez `@mailwoman/resolver-wof-sqlite` pour la résolution programmatique de coordonnées :

```sh
# Résolution de coordonnées (`mailwoman geocode` et `--resolve`)
npm install @mailwoman/resolver-wof-sqlite
```

Par programmation, associez `WOFCandidateTableLookup` (de `@mailwoman/resolver-wof-sqlite`) à `createWOFResolver` (de `@mailwoman/resolver`), puis passez le résolveur à `createRuntimePipeline` depuis `mailwoman/engine/runtime-pipeline`. Les racines résolues de `result.tree` contiennent alors un `placeID` et des coordonnées.

Lorsqu'aucune couche de points d'adresse ni d'interpolation de rues ne correspond, la résolution suit une hiérarchie administrative de coordonnées adaptée à la géographie de chaque pays :

```text
GB unit / NL PC6 / CA urban LDU   →   postcode, locality, dependent_locality, region, country
Allemagne                          →   postcode, locality, dependent_locality, region, country
tous les autres pays               →   locality, dependent_locality, postcode, region, country
```

Pour les déploiements dans le navigateur et les Workers, consultez [`@mailwoman/browser-runtime`](https://www.npmjs.com/package/@mailwoman/browser-runtime) pour l'inférence WASM SIMD (`model.mwn1`) et un Parser Web Worker hors du thread principal.

## Agrégation de points d'intérêt

Classez des villes, régions ou pays à partir de `poi-rollups.db` et `admin-global-priority.db` avec `mailwoman/poi/aggregate` :

```ts
import { wofExtractPathsByName } from "@mailwoman/resolver-wof-sqlite/paths"
import { poiRollupsDatabasePath, type POIRollupDatabase } from "@mailwoman/resolver-wof-sqlite/poi"
import type { PopulationDatabase } from "@mailwoman/resolver-wof-sqlite/population"
import { openBuiltClient } from "@mailwoman/sqlite/sealed"
import { aggregatePOIs, POIAggregateGroupBy, POIAggregateMetric } from "mailwoman/poi/aggregate"

using rollupsDB = await openBuiltClient<POIRollupDatabase>(poiRollupsDatabasePath())
using adminDB = await openBuiltClient<PopulationDatabase>(wofExtractPathsByName().adminGlobalPriority)

const result = await aggregatePOIs(
	{
		category: "Chinese restaurants",
		groupBy: POIAggregateGroupBy.Country,
		grouping: "europe",
		metric: POIAggregateMetric.PerCapita,
		limit: 10,
	},
	{ rollupsDB, adminDB }
)
```

## Paquets de l'écosystème

Chaque étape du pipeline et chaque surface d'exécution est livrée dans son propre paquet. `mailwoman` assemble la pile principale prête à l'emploi.

| Paquet                                                                                             | Rôle                                                                                                                                 |
| -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| [`mailwoman`](https://www.npmjs.com/package/mailwoman)                                             | CLI principale et bibliothèque `createParser`                                                                                        |
| [`create-mailwoman`](https://www.npmjs.com/package/create-mailwoman)                               | Générateur de projets pour navigateur, Docker, proxy, déduplication et workflows BYOD                                                |
| [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core)                                 | Types principaux, coordinateur de pipeline, décodeur et dictionnaires                                                                |
| [`@mailwoman/neural`](https://www.npmjs.com/package/@mailwoman/neural)                             | Moteur d'inférence neuronale (`NativeNeuralRunner` Rust N-API par défaut sous Node avec repli ONNX Runtime, et WASM SIMD navigateur) |
| [`@mailwoman/neural-weights-en-us`](https://www.npmjs.com/package/@mailwoman/neural-weights-en-us) | Poids embarqués du modèle mondial byte-stem en-US                                                                                    |
| [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex)                               | Tables postales de référence, règles par pays et formatage d'adresses                                                                |
| [`@mailwoman/browser-runtime`](https://www.npmjs.com/package/@mailwoman/browser-runtime)           | Chargeur de versions navigateur, client analyseur Web Worker et packs hors ligne                                                     |
| [`@mailwoman/api`](https://www.npmjs.com/package/@mailwoman/api)                                   | API unifiée HTTP + OGC API (Common, Features, Search, DGGS) + OpenAPI 3.1                                                            |
| [`@mailwoman/mcp`](https://www.npmjs.com/package/@mailwoman/mcp)                                   | Serveur MCP local pour agents d'IA                                                                                                   |
| [`@mailwoman/nominatim`](https://www.npmjs.com/package/@mailwoman/nominatim)                       | API HTTP prête à l'emploi compatible Nominatim                                                                                       |
| [`@mailwoman/photon`](https://www.npmjs.com/package/@mailwoman/photon)                             | API HTTP prête à l'emploi d'autocomplétion compatible Photon                                                                         |
| [`@mailwoman/libpostal`](https://www.npmjs.com/package/@mailwoman/libpostal)                       | API HTTP prête à l'emploi d'analyse et d'expansion compatible libpostal                                                              |
| [`@mailwoman/maplibre-geocoder`](https://www.npmjs.com/package/@mailwoman/maplibre-geocoder)       | Contrôle de géocodeur MapLibre GL JS sans React et adaptateur HTTP                                                                   |
| [`@mailwoman/react`](https://www.npmjs.com/package/@mailwoman/react)                               | Composants d'exploration React et hooks sans interface                                                                               |
| [`@mailwoman/entity-resolution`](https://www.npmjs.com/package/@mailwoman/entity-resolution)       | Déduplication d'adresses et rapprochement d'enregistrements entre jeux de données                                                    |

## Documentation

- [Documentation et guides](https://mailwoman.post)
- [Présentation du produit](https://mailwoman.post/product)
- [Dépôt GitHub](https://github.com/sister-software/mailwoman)

## Licence

Double licence sous `AGPL-3.0-only OR LicenseRef-Commercial`. La licence commerciale lève les obligations de partage du code source de l'AGPL — voir [mailwoman.post/license](https://mailwoman.post/license).
