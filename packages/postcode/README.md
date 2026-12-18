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
