<p align="center">
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/phrase-grouper/README.md"><img src="https://img.shields.io/badge/lang-English-1d40bc?style=flat-square" alt="English"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/phrase-grouper/README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/phrase-grouper/README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/phrase-grouper/README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/phrase-grouper/README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/phrase-grouper/README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/phrase-grouper/README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/phrase-grouper/README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/phrase-grouper/README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/phrase-grouper/README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/phrase-grouper/README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/phrase-grouper

Discover coherent phrase boundaries in free-text address inputs using universal structural cues. Emit ranked `PhraseProposal` candidates for streets, localities, postcodes, region abbreviations, house numbers, and venues without place-name dictionaries.

## Install

```sh
npm install @mailwoman/phrase-grouper @mailwoman/normalize @mailwoman/postcode
```

## Quick start

```ts
import { normalize } from "@mailwoman/normalize"
import { groupPhrasesSync } from "@mailwoman/phrase-grouper"
import { computeQueryShape } from "@mailwoman/postcode/recognizer/query-shape"

const input = normalize("1600 Amphitheatre Parkway, Mountain View, CA 94043")
const proposals = groupPhrasesSync(input, computeQueryShape(input))

for (const proposal of proposals.slice(0, 4)) {
	console.log(proposal.kindHypothesis, proposal.span.body, proposal.confidence)
}
```

Proposals may overlap and are sorted from highest to lowest confidence so downstream reconciliation can pick the strongest non-overlapping parse.

## Proposed phrase kinds

| Kind                  | Structural triggers                                                        |
| --------------------- | -------------------------------------------------------------------------- |
| `STREET_PHRASE`       | Number plus capitalized words or hyphenated street names                   |
| `LOCALITY_PHRASE`     | Capitalized word sequence after a delimiter or beside a region or postcode |
| `VENUE_PHRASE`        | Capitalized phrase ahead of a street phrase                                |
| `POSTCODE`            | Recognized postcode spans from `QueryShape`                                |
| `REGION_ABBREVIATION` | State or province abbreviations near the tail                              |
| `NUMERIC`             | Standalone numeric tokens (candidate house numbers)                        |
| `HYPHENATED_COMPOUND` | Hyphenated names such as `Winston-Salem`                                   |

## API

- `groupPhrasesSync(input, shape, locale?, opts?)` — synchronous, pure boundary proposer returning `PhraseProposal[]`.
- `groupPhrases(input, shape, locale?, opts?)` — async wrapper matching `@mailwoman/core`'s `RuntimePipelineStages` interface.
- Individual rules (`scoreStreetPhrase`, `scoreLocalityPhrase`, `scoreVenuePhrase`, `scorePostcode`, `scoreRegionAbbreviation`, `scoreNumeric`, `scoreHyphenatedCompound`, and `tokenizeSegment`) are exported for direct use.

## Related

- [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core) — runtime pipeline coordinator that runs phrase grouping and grouper audit
- [`@mailwoman/kind-classifier`](https://www.npmjs.com/package/@mailwoman/kind-classifier) — classifies overall query kind
- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — supplies `computeQueryShape`
- [Mailwoman documentation](https://mailwoman.post)

## License

Dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`. Commercial licensing waives AGPL source-sharing obligations — see [mailwoman.post/license](https://mailwoman.post/license).
