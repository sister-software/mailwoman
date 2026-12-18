<p align="center">
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/postcode/README.md"><img src="https://img.shields.io/badge/lang-English-1d40bc?style=flat-square" alt="English"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/postcode/README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/postcode/README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/postcode/README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/postcode/README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/postcode/README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/postcode/README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/postcode/README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/postcode/README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/postcode/README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/postcode/README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/postcode

International postcode syntax validation, span detection, partial completion checks, and zero-copy binary postcode readers. Everything operates in memory on strings or `Uint8Array` buffers with no filesystem dependencies.

## Install

```sh
npm install @mailwoman/postcode
```

## Quick start

```ts
import { acceptPostcode, countriesFromPostcodeFormat, subregionsForPostcode } from "@mailwoman/postcode"

acceptPostcode("SW1A 1AA", "GB") // true
countriesFromPostcodeFormat("110 00") // ["CZ", "SK", "SE", "GR"]
subregionsForPostcode("35203", "US") // [{ key: "AL", isoid: "AL" }]
```

Check whether a partial postcode prefix can complete to a valid code, or detect postcode spans inside a full address line:

```ts
import { canComplete } from "@mailwoman/postcode"
import { findPostcodeSpans } from "@mailwoman/postcode/postal-spans"

canComplete("SW1A", { countries: ["GB"] })
findPostcodeSpans("10 Downing Street, London SW1A 2AA")
```

## Syntax, membership, and geography

`@mailwoman/postcode` keeps three distinct questions separate:

- **Syntax (`acceptPostcode`, `hasPostcodeForm`, `countriesFromPostcodeFormat`, `canComplete`):** Checks whether a full or partial value matches a country's postcode grammar (including common written variants such as dashless US ZIP+4). A shared format such as five digits returns every matching country.
- **Membership (`PostcodeBinaryLookup`, `RangePostcodeBinaryLookup`, `PostcodePrefixIndexLookup`):** Reads compact `PCB1` exact-code binaries and `PFX1` prefix indexes from a `Uint8Array` or HTTP byte range to verify allocated codes without loading a JavaScript hash table.
- **Geography (`subregionsForPostcode`, `candidateSystemsForPostcode`, `isUnitGradePostcodeHit`, `areaPostcodeLeadsLocality`):** Maps prefixes to subregions and exposes measured postcode granularity tiers (unit-grade vs area-grade).

## Subpath exports

| Subpath                                      | Key exports                                                                                                                                                                                                                  |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@mailwoman/postcode`                        | `acceptPostcode`, `hasPostcodeForm`, `canComplete`, `countriesFromPostcodeFormat`, `subregionsForPostcode`, `normalizePostcodeDisplay`, `candidateSystemsForPostcode`, `isUnitGradePostcodeHit`, `areaPostcodeLeadsLocality` |
| `@mailwoman/postcode/postal-spans`           | `findPostcodeSpans`                                                                                                                                                                                                          |
| `@mailwoman/postcode/recognizer/postal`      | `postal` grammar family, `postalCandidates`, `acceptingCountries`, `splitPrintedPostcode`                                                                                                                                    |
| `@mailwoman/postcode/recognizer/query-shape` | `computeQueryShape` (composes `structure` and `postal` recognizers)                                                                                                                                                          |
| `@mailwoman/postcode/binary-resolver`        | `PostcodeBinaryLookup`, `serializePostcodeBinary`, GB sector aggregators                                                                                                                                                     |
| `@mailwoman/postcode/range-binary-resolver`  | `RangePostcodeBinaryLookup`, `httpPostcodeRangeReader`                                                                                                                                                                       |
| `@mailwoman/postcode/prefix`                 | `PostcodePrefixIndexLookup`, `serializePostcodePrefixIndex`                                                                                                                                                                  |

## Related

- [`@mailwoman/recognizer`](https://www.npmjs.com/package/@mailwoman/recognizer) — WebAssembly grammar engine powering `postal` and `computeQueryShape`
- [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex) — per-country address formatting and postal tables
- [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver) — address tree resolver that applies postcode coherence
- [Mailwoman documentation](https://mailwoman.post)

## License

Dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`. Commercial licensing waives AGPL source-sharing obligations — see [mailwoman.post/license](https://mailwoman.post/license).
