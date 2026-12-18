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
