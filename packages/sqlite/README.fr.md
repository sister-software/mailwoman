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

# @mailwoman/sqlite

Un client [Kysely](https://kysely.dev/) typé au-dessus du module intégré `node:sqlite` de Node.js, associé à un cycle de vie atomique de construction et de scellement pour les artefacts de base de données en lecture seule.

## Installation

```sh
npm install @mailwoman/sqlite
```

Nécessite Node.js `^24.22.3 || >=26.13.1`.

## Démarrage rapide

```ts
import { DatabaseClient } from "@mailwoman/sqlite/client"

interface PlacesDatabase {
	places: { id: number; name: string }
}

using db = DatabaseClient.temp<PlacesDatabase>()

await db.schema
	.createTable("places")
	.addColumn("id", "integer", (col) => col.primaryKey())
	.addColumn("name", "text", (col) => col.notNull())
	.execute()

await db.insertInto("places").values({ id: 1, name: "Paris" }).execute()
const place = await db.selectFrom("places").selectAll().where("id", "=", 1).executeTakeFirst()
console.log(place?.name) // "Paris"
```

Passez un chemin de fichier à `new DatabaseClient<PlacesDatabase>(path)` pour une base de données persistante, ou utilisez `DatabaseClient.temp()` pour une connexion en mémoire.

## Ouvrir des artefacts construits

Ouvrez les artefacts de base de données en lecture seule avec `openBuiltClient` :

```ts
import { openBuiltClient } from "@mailwoman/sqlite/sealed"

using db = await openBuiltClient<PlacesDatabase>("/data/places.db")
const places = await db.selectFrom("places").selectAll().execute()
```

`openBuiltClient` ouvre en lecture seule par défaut. Passez `{ write: true }` pour écrire dans un fichier temporaire non scellé. Les artefacts scellés refusent les écritures avec `SealedArtifactError`. Gérez toujours le client retourné avec `using`, car `Symbol.dispose` ferme la connexion de manière synchrone.

## Construire et sceller atomiquement

Utilisez `buildSealedArtifact()` depuis `@mailwoman/sqlite/sealed/build` pour construire des bases de données de remplacement sans exposer de fichiers partiellement écrits :

1. Ingérez les lignes dans une base de données temporaire de préparation à côté de la destination.
2. Exécutez votre callback `finish` pour créer les index, écrire les métadonnées et vérifier les lignes.
3. Exécutez `VACUUM`, effectuez un checkpoint du journal write-ahead, définissez les permissions sur `0444` et remplacez atomiquement le fichier final.

## Primitives SQLite directes

En plus des constructeurs typés de requêtes et de schémas de Kysely, `DatabaseClient` expose `exec()` pour les pragmas et les tables virtuelles, `prepare()` pour les requêtes préparées synchrones, et `function()` pour enregistrer des fonctions SQLite personnalisées. Des sous-chemins supplémentaires fournissent les écritures par lots (`./batched`), l'introspection de schéma (`./introspection`) et la classe de base `SQLiteLookup` (`./lookup`).

## Voir aussi

- [`@mailwoman/resolver-wof-sqlite`](https://www.npmjs.com/package/@mailwoman/resolver-wof-sqlite) — recherches SQLite Who's On First construites sur ce client
- [Documentation Mailwoman](https://mailwoman.post)

## Licence

Double licence sous `AGPL-3.0-only OR LicenseRef-Commercial`. La licence commerciale lève les obligations de partage du code source liées à l'AGPL — voir [mailwoman.post/license](https://mailwoman.post/license).
