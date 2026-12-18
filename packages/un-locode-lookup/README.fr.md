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
