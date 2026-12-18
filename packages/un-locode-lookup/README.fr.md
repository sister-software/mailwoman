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

# @mailwoman/un-locode-lookup

Résout hors ligne les lieux et les coordonnées vers les identifiants de commerce et de transport UN/LOCODE (`US NYC`, `NL RTM`) avec `node:sqlite`. Effectue la correspondance par pays et nom de lieu sans tenir compte des signes diacritiques, ou par coordonnée la plus proche, et s'intègre directement à [`@mailwoman/annotations`](https://www.npmjs.com/package/@mailwoman/annotations).

## Installation

```sh
npm install @mailwoman/un-locode-lookup
```

## Démarrage rapide

Construisez une base de données SQLite à partir de la liste de codes CSV UNECE UN/LOCODE, puis interrogez-la depuis la CLI ou Node :

```sh
npx @mailwoman/un-locode-lookup build --csv code-list.csv --out un-locode.db
npx @mailwoman/un-locode-lookup --db un-locode.db --country NL --name "Rotterdam"
# {"unLocode":"NL RTM"}

npx @mailwoman/un-locode-lookup --db un-locode.db -- 40.7128 -74.0060
# {"unLocode":"US NYC"}
```

```ts
import { UNLocodeLookup, makeUNLocodeAnnotator } from "@mailwoman/un-locode-lookup"

using lookup = new UNLocodeLookup({ databasePath: "un-locode.db" })
lookup.byName("US", "New York") // "US NYC"
lookup.nearest(51.92, 4.48) // "NL RTM"

const annotator = makeUNLocodeAnnotator(lookup)
```

La correspondance par nom est insensible à la casse et aux signes diacritiques. `makeUNLocodeAnnotator()` tente d'abord `byName()` lorsque le pays et le nom du lieu sont présents, puis se rabat sur `nearest()` dans la limite de `maxKm` (25 km par défaut).

## Attribution des données et conditions

La liste de codes provient de la publication [UNECE UN/LOCODE](https://unece.org/trade/cefact/unlocode-code-list-country-and-territory). Ce paquet ne distribue aucune copie du jeu de données UN/LOCODE. Consultez les conditions de publication de la CEE-ONU (UNECE) avant de redistribuer ou d'utiliser commercialement une base de données générée.

## Licence

Double licence sous `AGPL-3.0-only OR LicenseRef-Commercial`. La licence commerciale lève les obligations de partage du code source de l'AGPL — voir [mailwoman.post/license](https://mailwoman.post/license).
