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

# @mailwoman/timezone-lookup

Résolvez n'importe quelle latitude et longitude vers son identifiant de fuseau horaire IANA et son décalage UTC actuel hors ligne sur le serveur. Exécute des requêtes rapides point-dans-polygone préfiltrées par boîte englobante sur `node:sqlite`, calcule les décalages via l'API native `Intl` sans dépendance à une base tz et se branche directement sur [`@mailwoman/annotations`](https://www.npmjs.com/package/@mailwoman/annotations).

## Installation

```sh
npm install @mailwoman/timezone-lookup
```

## Démarrage rapide

Construisez une base de données SQLite à partir d'une archive GeoJSON de [timezone-boundary-builder](https://github.com/evansiroky/timezone-boundary-builder), puis interrogez-la depuis la CLI ou Node :

```sh
npx @mailwoman/timezone-lookup build --geojson combined-with-oceans.json --out timezone.db
npx @mailwoman/timezone-lookup --db timezone.db -- 40.7128 -74.0060
# {"timezone":"America/New_York","offsetSec":-18000}
```

```ts
import { TimezoneLookup, makeTimezoneAnnotator, offsetSecForTimezone } from "@mailwoman/timezone-lookup"

using lookup = new TimezoneLookup({ databasePath: "timezone.db" })
const tz = lookup.explore(35.6762, 139.6503) // "Asia/Tokyo"
const offsetSec = tz ? offsetSecForTimezone(tz) : null // 32400

const annotator = makeTimezoneAnnotator(lookup)
```

## Attribution des données

Construit à partir des polygones de [timezone-boundary-builder](https://github.com/evansiroky/timezone-boundary-builder) (ODbL). Les conditions d'attribution et de partage à l'identique s'appliquent à toute base de données de fuseaux horaires générée que vous redistribuez.

## Licence

Double licence sous `AGPL-3.0-only OR LicenseRef-Commercial`. La licence commerciale lève les obligations de partage du code source de l'AGPL — voir [mailwoman.post/license](https://mailwoman.post/license).
