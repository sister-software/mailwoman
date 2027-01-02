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
// { blockingKey: "hn=1600|st=amphitheatre parkway|loc=mountain view|reg=ca|pc=94043", formatted: "…", geocode: null, … }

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
