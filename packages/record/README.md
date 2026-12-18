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
