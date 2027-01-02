<p align="center">
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/record/README.md"><img src="https://mailwoman.post/img/badges/lang-en-active.svg" alt="English"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/record/README.de.md"><img src="https://mailwoman.post/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/record/README.es.md"><img src="https://mailwoman.post/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/record/README.fr.md"><img src="https://mailwoman.post/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/record/README.it.md"><img src="https://mailwoman.post/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/record/README.pt-BR.md"><img src="https://mailwoman.post/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/record/README.ar.md"><img src="https://mailwoman.post/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/record/README.zh-Hans.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/record/README.zh-Hant.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/record/README.ja.md"><img src="https://mailwoman.post/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/record/README.ko.md"><img src="https://mailwoman.post/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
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
// { blockingKey: "hn=1600|st=amphitheatre parkway|loc=mountain view|reg=ca|pc=94043", formatted: "…", geocode: null, … }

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
