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

# @mailwoman/fastify

Ajoutez l'analyse locale d'adresses, le géocodage et la recherche de POI à n'importe quelle application Fastify 5 en un seul enregistrement de plugin — sans aucun service de géocodage externe.

Enregistrez `@mailwoman/fastify` pour monter les routes `/parse`, `/geocode`, `/poi` et `/health` alignées sur [`@mailwoman/api`](https://www.npmjs.com/package/@mailwoman/api), ainsi qu'un décorateur typé `fastify.mailwoman` pour les appels programmatiques directs.

## Installation

```sh
npm install @mailwoman/fastify fastify
```

## Démarrage rapide

```ts
import mailwomanFastify from "@mailwoman/fastify"
import Fastify from "fastify"

const app = Fastify()
await app.register(mailwomanFastify, {
	prefix: "/geo",
	candidateDatabasePath: "/data/wof/candidate.db",
})
await app.listen({ port: 8080 })
```

```sh
curl -sX POST http://localhost:8080/geo/geocode \
  -H "content-type: application/json" \
  -d '{"address":"350 5th Ave, New York, NY 10118"}'
```

## Routes

Chaque route partage ses schémas de requête et de réponse avec `@mailwoman/api` :

| Route           | Corps / paramètres         | Réponse                                                                                          |
| --------------- | -------------------------- | ------------------------------------------------------------------------------------------------ |
| `POST /parse`   | `{ address, input_mode? }` | Composants analysés et arbre (`debug` vaut `null`)                                               |
| `GET /parse`    | `?address=`                | Identique à `POST /parse`                                                                        |
| `POST /geocode` | `{ address, input_mode? }` | `GeocodeResult` (coordonnée, niveau de résolution, hiérarchie administrative, candidats classés) |
| `POST /poi`     | `{ query }`                | Intention POI et résultats (`501` lorsque `poiDatabasePath` n'est pas défini)                    |
| `GET /health`   | —                          | `{ status, uptime_s, version }`                                                                  |

Des entrées `address` ou `query` manquantes ou vides renvoient `400 { error, detail }`.

## Décorateur programmatique

Appelez le même moteur directement depuis n'importe quel gestionnaire Fastify :

```ts
const parsed = await app.mailwoman.parse("350 5th Ave, New York, NY 10118")
const geo = await app.mailwoman.geocode("Paris", { defaultCountry: "US" })
const poi = await app.mailwoman.poi("coffee near Union Square")
```

`geocode(text, options?)` accepte des options par appel :

| Option           | Type                                      | Effet                                                             |
| ---------------- | ----------------------------------------- | ----------------------------------------------------------------- |
| `inputMode`      | `"auto"`, `"formatted"` ou `"fragmented"` | Registre d'entrée utilisé lors de l'analyse                       |
| `bias`           | `Array<{ lat, lon, weight? }>`            | Points à proximité desquels le résolveur privilégie les candidats |
| `parentPlace`    | `{ id, source, strength }`                | Lieu parent délimitant chaque recherche pour cette requête        |
| `defaultCountry` | Code ISO 3166-1 alpha-2                   | Filtre de pays limité à cet appel unique                          |

## Options du plugin

Le plugin initialise son moteur de façon paresseuse lors de la première requête et le ferme automatiquement à l'arrêt de Fastify.

| Option                  | Type               | Rôle                                                                                                                          |
| ----------------------- | ------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| `candidateDatabasePath` | `string`           | Chemin vers `candidate.db`. Active les sessions complètes de géocodage sur les couches installées sous `$MAILWOMAN_DATA_ROOT` |
| `resolveDatabasePath`   | `string`           | Base administrative WOF de secours lorsqu'aucun gazetteer de candidats ne résout                                              |
| `poiDatabasePath`       | `string`           | Chemin vers `poi.db`. Active `POST /poi` et `app.mailwoman.poi`                                                               |
| `locale`                | `string`           | Fige une locale de poids pour cet enregistrement (enregistrez deux fois sous des préfixes distincts pour plusieurs locales)   |
| `prefix`                | `string`           | Préfixe de route tel que `"/geo"`                                                                                             |
| `pipeline`              | `InjectedPipeline` | Fonction d'analyse préconstruite ou doublure de test. Ignore le chargement des poids. Vous gérez son cycle de vie             |

Lorsque `candidateDatabasePath` et `resolveDatabasePath` sont tous deux omis, le plugin fonctionne uniquement avec les poids : `/parse` fonctionne hors ligne et `/geocode` renvoie les composants analysés avec `lat` et `lon` à `null`.

## Licence

Double licence sous `AGPL-3.0-only OR LicenseRef-Commercial`. La licence commerciale lève les obligations AGPL de partage du code source — voir [mailwoman.post/license](https://mailwoman.post/license).
