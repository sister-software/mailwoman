<p align="center">
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/kind-classifier/README.md"><img src="https://img.shields.io/badge/lang-English-1d40bc?style=flat-square" alt="English"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/kind-classifier/README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/kind-classifier/README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/kind-classifier/README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/kind-classifier/README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/kind-classifier/README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/kind-classifier/README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/kind-classifier/README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/kind-classifier/README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/kind-classifier/README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/kind-classifier/README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/kind-classifier

Classify geographic inputs by query kind before running full address parsing. Identify structured addresses, bare postcodes, bare localities, intersections, PO boxes, landmarks, and search intent with ranked alternatives.

## Install

```sh
npm install @mailwoman/kind-classifier @mailwoman/normalize @mailwoman/postcode
```

## Quick start

```ts
import { classifyKindSync } from "@mailwoman/kind-classifier"
import { normalize } from "@mailwoman/normalize"
import { computeQueryShape } from "@mailwoman/postcode/recognizer/query-shape"

const input = normalize("1600 Amphitheatre Pkwy, Mountain View, CA 94043")
const shape = computeQueryShape(input)
const result = classifyKindSync(input, shape)

console.log(result.kind, result.confidence) // "structured_address"
console.log(result.alternatives)
```

## Query kinds

| Kind                                    | Example                                                                             |
| --------------------------------------- | ----------------------------------------------------------------------------------- |
| `structured_address`                    | `"1600 Amphitheatre Pkwy, Mountain View, CA 94043"`                                 |
| `postcode_only`                         | `"94043"` or `"SW1A 1AA"`                                                           |
| `locality_only`                         | `"Mountain View"`                                                                   |
| `intersection`                          | `"Market St & Van Ness Ave"`                                                        |
| `po_box`                                | `"PO Box 12345"`                                                                    |
| `landmark`                              | `"Eiffel Tower"`                                                                    |
| `near_me`, `route_pair`, `bare_toponym` | Spatial and navigational intent markers                                             |
| `poi_query`, `poi_category`             | Point-of-interest queries when a `poiLexicon` is supplied to `createKindClassifier` |
| `vague`                                 | Unstructured text with low structural signal                                        |

## API

- `classifyKindSync(input, shape)` — synchronous, pure classifier returning `QueryKindResult` (`kind`, `confidence`, `alternatives`, `intentMarkers`).
- `classifyKind(input, shape, locale?)` — async variant matching `@mailwoman/core`'s `RuntimePipelineStages` interface.
- `createKindClassifier({ poiLexicon })` — builds a classifier that also scores `poi_query` and `poi_category` against an injected POI phrase lookup without bundling dictionaries.
- Individual scorers (`scoreStructuredAddress`, `scorePostcodeOnly`, `scoreLocalityOnly`, `scoreIntersection`, `scorePoBox`, `scoreLandmark`, `scoreVenueLandmark`, `scoreVague`, `scoreNearMe`, `scoreRoutePair`, `scoreBareToponym`) and `deriveIntentMarkers` are exported for custom composition.

## Related

- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — `computeQueryShape` feeds structural features into classification
- [`@mailwoman/locale-hint`](https://www.npmjs.com/package/@mailwoman/locale-hint) — detects query locale
- [`@mailwoman/phrase-grouper`](https://www.npmjs.com/package/@mailwoman/phrase-grouper) — proposes candidate phrase spans
- [Mailwoman documentation](https://mailwoman.post)

## License

Dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`. Commercial licensing waives AGPL source-sharing obligations — see [mailwoman.post/license](https://mailwoman.post/license).
