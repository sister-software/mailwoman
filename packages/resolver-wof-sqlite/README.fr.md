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

# @mailwoman/resolver-wof-sqlite

Un backend SQLite rapide pour le référentiel [Who's On First](https://whosonfirst.org/) sous Node.js. Il résout les requêtes de lieux avec FTS5, les boîtes englobantes R*Tree et les tables de candidats, et inclut des moteurs de correspondance FST v7, le test d'inclusion dans un polygone, le géocodage inverse et des lecteurs de points d'adresse indexés par clé.

## Installation

```sh
npm install @mailwoman/resolver-wof-sqlite
```

Nécessite Node.js 22 ou supérieur pour le module intégré `node:sqlite`.

## Démarrage rapide

```ts
import { WOFSQLitePlaceLookup } from "@mailwoman/resolver-wof-sqlite"

using lookup = new WOFSQLitePlaceLookup({
	databasePath: "/path/to/whosonfirst-data-admin-us-latest.db",
	buildFTS: true,
})

const candidates = await lookup.findPlace({
	text: "Springfield",
	placetype: "locality",
	country: "US",
})

for (const place of candidates) {
	console.log(place.id, place.name, place.lat, place.lon, place.score)
}
```

## Routage multi-bases et filtres géographiques

Passez un tableau de chemins de bases de données pour attacher des bases administratives et postales sur une même connexion. Les requêtes sont routées automatiquement par type de lieu d'après les noms de schéma dérivés (`admin_*`, `postalcode_*`), ou vous pouvez attribuer explicitement `schemaName` et `placetypes`.

```ts
using lookup = new WOFSQLitePlaceLookup({
	databasePath: ["/data/whosonfirst-data-admin-us-latest.db", "/data/whosonfirst-data-postalcode-us-latest.db"],
})

const near = await lookup.findPlace({
	text: "Springfield",
	placetype: "locality",
	near: { lat: 39.78, lon: -89.65, maxDistanceKm: 200 },
})
```

Filtrez les résultats avec `near` pour la pondération par distance et un rayon limite optionnel, ou passez `bbox` pour une intersection de boîtes englobantes R*Tree. Les jetons bruts correspondent à des expressions, et un `*` final exécute une recherche par préfixe FTS5 (comme `"902*"`).

## Construire l'index FTS5

Les distributions SQLite officielles de Who's On First n'incluent pas d'index FTS5. Construisez `place_search` et `place_bbox` une seule fois avec `mailwoman gazetteer build fts <path>` ou par programmation :

```ts
import { DatabaseSync } from "node:sqlite"

import { buildPlaceSearchFTS } from "@mailwoman/resolver-wof-sqlite/fts"

using db = new DatabaseSync("/path/to/wof.db")
const { created, indexedRows } = buildPlaceSearchFTS(db)
```

`WOFSQLitePlaceLookup` vérifie dès sa construction que toute base contenant une table `spr` dispose aussi d'une table `place_search` et d'un nom de schéma routable, afin d'échouer tôt plutôt que de renvoyer silencieusement des résultats vides.

## Fonctionnalités supplémentaires

| Export / sous-chemin                                       | Rôle                                                                                       |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `WOFCandidateTableLookup`                                  | Recherche en un seul accès sur des tables de candidats préconstruites                      |
| `WOFReverseGeocoder`                                       | Géocodage inverse par point-dans-polygone et boîte englobante                              |
| `WOFPolygonStore` (`./polygon-store`)                      | Recherches mises en cache de géométries polygonales GeoJSON et `containsPoint`             |
| `placesIntersecting` (`./extent`)                          | Intersection d'emprises par boîte englobante et polygone avec parts de couverture          |
| `resolvePlacePopulations` (`./population`)                 | Recherches canoniques de population avec provenance du millésime                           |
| `@mailwoman/resolver-wof-sqlite/fst`                       | Lecteur et sérialiseur FST v7 pour l'autocomplétion hors ligne et les a priori du décodeur |
| `@mailwoman/resolver-wof-sqlite/address/keys/point-lookup` | Lecteur asynchrone de points d'adresse par clé partagé entre Node, navigateurs et Workers  |

Chaque `WOFSQLitePlaceLookup` possède une connexion `node:sqlite` sérialisée. Pour les serveurs concurrents, créez une instance par worker ou par emplacement de pool.

## Attribution des données

Les données Who's On First sont publiées sous licence [CC-BY 4.0](https://creativecommons.org/licenses/by/4.0/). Les applications affichant des résultats résolus issus de Who's On First doivent inclure une mention telle que :

> Données de lieux issues de [Who's On First](https://whosonfirst.org/) © Mapzen et contributeurs, CC-BY 4.0.

## Paquets associés

- [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver) — moteur de classement et de cohérence au niveau de l'arbre
- [`@mailwoman/resolver-wof-wasm`](https://www.npmjs.com/package/@mailwoman/resolver-wof-wasm) — équivalent WebAssembly pour navigateur
- [`@mailwoman/sqlite`](https://www.npmjs.com/package/@mailwoman/sqlite) — client SQLite typé avec Kysely
- [Documentation Mailwoman](https://mailwoman.post)

## Licence

Sous double licence `AGPL-3.0-only OR LicenseRef-Commercial`. La licence commerciale lève les obligations de partage de code source de l'AGPL — voir [mailwoman.post/license](https://mailwoman.post/license). Les données Who's On First sont licenciées séparément sous CC-BY 4.0.
