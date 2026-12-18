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
