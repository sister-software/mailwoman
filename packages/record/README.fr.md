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

# @mailwoman/record

Construisez des enregistrements propres en TypeScript pur pour le rapprochement et la déduplication guidés par le géocodage. Normalisez les adresses postales, analysez les noms de personnes avec titres, suffixes et particules, et retirez les formes juridiques des noms d'organisations en tenant compte de la juridiction et du domaine.

## Installation

```sh
npm install @mailwoman/record
```

## Démarrage rapide

```ts
import { canonicalizeOrganizationName, parsePersonName, toPostalAddress } from "@mailwoman/record"

const address = toPostalAddress(
	{ house_number: "1600", road: "Amphitheatre Parkway", city: "Mountain View", state: "CA", postcode: "94043" },
	{ country: "US" }
)
// { canonicalKey: "1600 amphitheatre pkwy mountain view ca 94043", formatted: "…", geocode: null, … }

parsePersonName("Dr. Elena de la Vega, MD")
// { prefix: "Dr.", given: "Elena", middle: null, family: "Vega", familyParticle: "de la", suffix: "MD", nickname: null }

canonicalizeOrganizationName("Acme Health LLC dba Acme Clinic")
// { raw: "…", canonical: "acme health", designations: ["llc"], dba: "acme clinic" }
```

## Normalisateurs

- **Enregistrements d'adresse** (`@mailwoman/record/address`) — `toPostalAddress()` associe les composants analysés à une clé de correspondance déterministe et à une chaîne formatée issue de [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex), et `withGeocode()` attache les coordonnées résolues ainsi que les métadonnées hiérarchiques.
- **Noms de personnes** (`@mailwoman/record/name`) — `parsePersonName()` sépare les préfixes, prénoms et deuxièmes prénoms, particules de nom de famille (`van`, `de la`, `von`), noms de famille, suffixes générationnels et professionnels ainsi que les surnoms, y compris l'inversion `Last, First`.
- **Noms d'organisations** (`@mailwoman/record/organization`) — `canonicalizeOrganizationName()` extrait les clauses DBA et retire les formes juridiques (`LLC`, `GmbH`, `SAS`), avec des packs optionnels `{ jurisdiction, domain }` (tels que `{ domain: "healthcare" }` pour préserver les abréviations médicales).

Associez ces normalisateurs à [`@mailwoman/match`](https://www.npmjs.com/package/@mailwoman/match) ou [`@mailwoman/entity-resolution`](https://www.npmjs.com/package/@mailwoman/entity-resolution) pour un couplage d'enregistrements de bout en bout.

## Licence

Double licence sous `AGPL-3.0-only OR LicenseRef-Commercial`. La licence commerciale lève les obligations de partage du code source de l'AGPL — voir [mailwoman.post/license](https://mailwoman.post/license).
