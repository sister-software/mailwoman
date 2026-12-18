<p align="center">
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/codex/README.md"><img src="https://img.shields.io/badge/lang-English-1d40bc?style=flat-square" alt="English"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/codex/README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/codex/README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/codex/README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/codex/README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/codex/README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/codex/README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/codex/README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/codex/README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/codex/README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/codex/README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/codex

A per-country postal address formatter, layout validator, canonical key builder, and postal reference library. It covers 197 countries with zero network calls or databases and runs in Node, browsers, and edge workers.

## Install

```sh
npm install @mailwoman/codex
```

## Quick start

```ts
import { formatAddress, formatAddressRow } from "@mailwoman/codex/address/format"

formatAddress(
	{ house_number: "1600", street: "Pennsylvania Ave NW", locality: "Washington", region: "DC", postcode: "20500" },
	"US"
)
// "1600 Pennsylvania Ave NW\nWashington, DC 20500"

formatAddress({ street: "Willy-Brandt-Straße", house_number: "1", locality: "Berlin", postcode: "10557" }, "DE", {
	singleLine: true,
})
// "Willy-Brandt-Straße 1, 10557 Berlin"

formatAddressRow({ locality: "Paris", region: "Île-de-France", postcode: "75008" }, "FR", { singleLine: true })
// { raw: "75008 Paris", components: { postcode: "75008", locality: "Paris" }, unplaced: ["region"], script: "latin" }
```

## Format, validate, and match

- **`formatAddress(components, country, options?)`** (`@mailwoman/codex/address/format`) renders envelope lines by default or joins lines with each country's single-line convention when `singleLine: true` is set. Missing components never leave dangling separators, and an unknown country returns `""`.
- **`formatAddressRow(components, country, options?)`** (`@mailwoman/codex/address/format`) returns the formatted string together with the placed components, any `unplaced` tags omitted by that country's layout, and the chosen script order.
- **`validateRequiredComponents(components, country, options?)`** (`@mailwoman/codex/address/validate`) checks whether a component map satisfies every required slot of a country's registered postal layout.
- **`canonicalKey(components, options?)`** (`@mailwoman/codex/address/key`) produces a deterministic, lowercased, diacritic-stripped match key for record linkage.
- **`renderAddress(layout, components)`** (`@mailwoman/codex/address/render`) returns tagged `AddressPiece[]` spans for highlighters or custom UI renderers.

```ts
import { canonicalKey } from "@mailwoman/codex/address/key"
import { validateRequiredComponents } from "@mailwoman/codex/address/validate"

validateRequiredComponents(
	{ house_number: "1600", street: "Pennsylvania Ave NW", locality: "Washington", region: "DC", postcode: "20500" },
	"US"
)
// { status: "valid", country: "US", missing: [], ... }

canonicalKey({
	house_number: "123",
	street: "Main",
	street_suffix: "St",
	locality: "Portland",
	region: "OR",
	postcode: "97201",
})
// "123|main|st|portland|or|97201"
```

## Per-country reference tables

The root export exposes normative postal tables and branded types for major address systems (`us`, `fr`, `gb`, `de`, `ca`, `au`, `jp`, `nz`):

```ts
import { fr, us } from "@mailwoman/codex"

us.matchTrailingSuffix("Amphitheatre Pkwy")
// { canonical: "PARKWAY", matched: "Pkwy" }

fr.departementOfCodePostal("75008")
// "75"
```

| Namespace | Contents                                                                                                |
| --------- | ------------------------------------------------------------------------------------------------------- |
| `us`      | USPS Pub 28 street suffixes, directionals, unit designators, military addresses, ZIP types, state codes |
| `fr`      | La Poste code postal helpers, CEDEX rules, département and région tables, street types                  |
| `gb`      | Royal Mail postcode helpers, constituent countries, post town conventions                               |
| `de`      | Deutsche Post Postleitzahl helpers, Bundesland codes, street suffixes                                   |
| `ca`      | Canada Post postcode helpers, province codes, urban and rural FSA checks                                |
| `au`      | Australia Post postcode helpers and state abbreviations                                                 |
| `jp`      | Japanese prefecture tables and address helpers                                                          |
| `nz`      | New Zealand postcode and region helpers                                                                 |

Address line skeletons derive from Google's [libaddressinput](https://github.com/google/libaddressinput) (Apache-2.0) and UPU S42 templates.

## Related

- [`mailwoman`](https://www.npmjs.com/package/mailwoman) — parse free-text addresses into structured components
- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — postcode syntax validation, span detection, and granularity tiers
- [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver) — resolve parsed trees against a gazetteer
- [Mailwoman documentation](https://mailwoman.post)

## License

Dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`. Commercial licensing waives AGPL source-sharing obligations — see [mailwoman.post/license](https://mailwoman.post/license).
