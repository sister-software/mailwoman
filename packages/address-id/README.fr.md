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

# @mailwoman/address-id

Transforme toute adresse normalisée et géocodée en une clé primaire stable, adressée par le contenu, utilisable directement avec `GROUP BY` ou `JOIN ON`. Deux enregistrements correspondant au même lieu produisent la même clé sans registre central, sans générateur de séquences et sans passe floue.

## Installation

```sh
npm install @mailwoman/address-id
```

## Démarrage rapide

```ts
import { createPostalAddressConcordance, createPostalAddressID, parsePostalAddressID } from "@mailwoman/address-id"

const id = createPostalAddressID({
	address: "10 Rue de Rivoli, 75001 Paris",
	coordinate: { latitude: 48.8566, longitude: 2.3522 },
	country: "FR",
})
// "fr.891fb466257ffff.…"

const concordance = createPostalAddressConcordance({
	address: "100 Congress Ave, Austin, TX 78701",
	coordinate: { latitude: 30.2672, longitude: -97.7431 },
	country: "US",
	region: "TX",
	externalID: "nad-uuid-1234",
	externalSource: "usgov-nad",
})

parsePostalAddressID(concordance.id)
// { country: "us", region: "tx", state: "tx", cell: "89489e34677ffff", hash: "…" }
```

## Format de clé

Les clés prennent la forme `<cc>[-<region>].<H3-cell>.<hash>` (ou `<state>.<H3-cell>.<hash>` lorsque `country` est omis) :

- **Préfixe de portée** — code pays ISO 3166-1 alpha-2 avec subdivision facultative (`fr`, `us-tx`, `jp-13`), ordonné pour les parcours par plage.
- **Cellule H3** — hexagone de résolution 9 (~174 m de côté) qui absorbe les légères variations de coordonnées d'un géocodeur à l'autre.
- **Empreinte de contenu** — préfixe SHA-256 de 64 bits calculé sur l'adresse canonisée par [`@mailwoman/normalize`](https://www.npmjs.com/package/@mailwoman/normalize), afin que les différences de casse et de ponctuation produisent le même condensat.

Associez `createPostalAddressID` à [`@mailwoman/match`](https://www.npmjs.com/package/@mailwoman/match) lorsque vous avez également besoin d'une correspondance floue sur des enregistrements mal orthographiés ou partiels.

## Licence

Double licence sous `AGPL-3.0-only OR LicenseRef-Commercial`. La licence commerciale lève les obligations de partage du code source de l'AGPL — voir [mailwoman.post/license](https://mailwoman.post/license).
