<p align="center">
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/record/README.md"><img src="https://img.shields.io/badge/lang-English-1d40bc?style=flat-square" alt="English"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/record/README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/record/README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/record/README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/record/README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/record/README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/record/README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/record/README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/record/README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/record/README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/record/README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/record

Build clean, plain-TypeScript records for geocode-first matching and deduplication. Normalize postal addresses, parse person names with titles, suffixes, and surname particles, and strip legal entity designations from organization names with jurisdiction and domain awareness.

## Install

```sh
npm install @mailwoman/record
```

## Quick start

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

## Normalizers

- **Address records** (`@mailwoman/record/address`) — `toPostalAddress()` pairs parsed components with a deterministic match key and formatted string from [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex), and `withGeocode()` attaches resolved coordinates and hierarchy metadata.
- **Person names** (`@mailwoman/record/name`) — `parsePersonName()` splits prefixes, given and middle names, surname particles (`van`, `de la`, `von`), family names, generational and professional suffixes, and nicknames, including `Last, First` inversion.
- **Organization names** (`@mailwoman/record/organization`) — `canonicalizeOrganizationName()` extracts DBA clauses and strips legal forms (`LLC`, `GmbH`, `SAS`), with optional `{ jurisdiction, domain }` packs (such as `{ domain: "healthcare" }` to preserve medical abbreviations).

Pair these normalizers with [`@mailwoman/match`](https://www.npmjs.com/package/@mailwoman/match) or [`@mailwoman/entity-resolution`](https://www.npmjs.com/package/@mailwoman/entity-resolution) for end-to-end record linkage.

## License

Dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`. Commercial licensing waives AGPL source-sharing obligations — see [mailwoman.post/license](https://mailwoman.post/license).
