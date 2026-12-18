<p align="center">
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/registry/README.md"><img src="https://img.shields.io/badge/lang-English-1d40bc?style=flat-square" alt="English"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/registry/README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/registry/README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/registry/README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/registry/README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/registry/README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/registry/README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/registry/README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/registry/README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/registry/README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/registry/README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/registry

Validate, parse, and cross-reference standardized geographic and linguistic identifiers with branded TypeScript types and zero network calls. Covers ISO 3166-1 countries, IATA airports, BCP 47 language tags, ISO 639 languages, ISO 15924 scripts, date-scoped country groupings, and a SIMD-accelerated WebAssembly batch classifier.

## Install

```sh
npm install @mailwoman/registry
```

## Quick start

```ts
import {
	alpha2ForAlpha3,
	groupingMembers,
	interpretCountryOrAirportCode,
	isCountryCodeAlpha2,
	parseLanguageTag,
	unicodeScriptsOf,
} from "@mailwoman/registry"

isCountryCodeAlpha2("GB") // true (narrows to ISO.CountryCode_3166_1_Alpha2)
alpha2ForAlpha3("AUS") // "AU"
interpretCountryOrAirportCode("AUS") // both Australia (ISO 3166-1) and Austin-Bergstrom Airport (IATA)
parseLanguageTag("JA-JPAN-JP") // canonical RFC 5646 tag: "ja-Jpan-JP"
unicodeScriptsOf("Jpan") // ["Hani", "Hira", "Kana"]
groupingMembers("eu", { at: "2026-12-10" }) // active EU member states on that date
```

## Subpaths and bundle size

Import from narrow subpaths so your bundler retains only the lookup artifact you use:

| Subpath                                       | What it provides                                                                                    |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `@mailwoman/registry/iso3166/alpha2`          | `isCountryCodeAlpha2`, `parseCountryCodeAlpha2` (85-byte bitset)                                    |
| `@mailwoman/registry/iso3166/alpha3`          | `isCountryCodeAlpha3`, `parseCountryCodeAlpha3`                                                     |
| `@mailwoman/registry/iso3166/records`         | `getCountryByAlpha2`, `getCountryByAlpha3`, `getCountryByNumeric` (including formerly-used codes)   |
| `@mailwoman/registry/iso3166/relations`       | `alpha2ForAlpha3`, `alpha3ForAlpha2`, `alpha2ForNumeric`                                            |
| `@mailwoman/registry/iata/airports/validate`  | `isAirportCode`, `parseAirportCode`                                                                 |
| `@mailwoman/registry/iata/airports/records`   | `getAirportByIATA`, `airportsInCountry`                                                             |
| `@mailwoman/registry/overlap/country-airport` | `isCountryAirportCollision`, `interpretCountryOrAirportCode`                                        |
| `@mailwoman/registry/bcp47/tag`               | `parseLanguageTag`, `isLanguageTag`, `impliedScript`                                                |
| `@mailwoman/registry/iso639/languages`        | `parseLanguageSubtag`, `getLanguage` (suppressed script, macrolanguage, scope)                      |
| `@mailwoman/registry/iso15924/codes`          | `parseScriptCode`, `getScript`, `unicodeScriptsOf`, `isWrittenInScript`                             |
| `@mailwoman/registry/groupings`               | `getGrouping`, `groupingMembers`, `groupingsOf`, `isGroupingID` (political and continent groupings) |
| `@mailwoman/registry/normalize`               | `canonicalSpelling` (explicit trimming and uppercasing with audit flags)                            |

Every predicate checks canonical case and length against the compiled snapshot, narrowing `string` to its branded type. Use `inspectArtifact()` to read any artifact's profile and coverage metadata.

## WebAssembly batch classification

Classify large batches of packed 3-letter codes in a single boundary crossing using the bundled scalar or SIMD WebAssembly modules:

```ts
import { readFile } from "node:fs/promises"

import { ClassifyMask, createRegistry, preferredWasmVariant, registryWasmURL } from "@mailwoman/registry/wasm"

const wasm = await readFile(registryWasmURL(preferredWasmVariant()))
const registry = await createRegistry({ wasm })

const packed = new TextEncoder().encode("AUSSFOGBR")
const masks = new Uint8Array(3)
registry.countryAirport.classifyManyInto(packed, masks)
// masks[0] === ClassifyMask.Country | ClassifyMask.Airport | ClassifyMask.Collision
```

## Data attribution

Compiled from pinned open snapshots: [Wikidata](https://www.wikidata.org/) ISO 3166-1 and continent membership claims (CC0), [OurAirports](https://ourairports.com/) `airports.csv` (public domain), and the [IANA Language Subtag Registry](https://www.iana.org/assignments/language-subtag-registry/language-subtag-registry) (CC0 1.0).

## License

Dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`. Commercial licensing waives AGPL source-sharing obligations — see [mailwoman.post/license](https://mailwoman.post/license).
