<p align="center">
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/phrase-grouper/README.md"><img src="https://mailwoman.post/img/badges/lang-en-active.svg" alt="English"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/phrase-grouper/README.de.md"><img src="https://mailwoman.post/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/phrase-grouper/README.es.md"><img src="https://mailwoman.post/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/phrase-grouper/README.fr.md"><img src="https://mailwoman.post/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/phrase-grouper/README.it.md"><img src="https://mailwoman.post/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/phrase-grouper/README.pt-BR.md"><img src="https://mailwoman.post/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/phrase-grouper/README.ar.md"><img src="https://mailwoman.post/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/phrase-grouper/README.zh-Hans.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/phrase-grouper/README.zh-Hant.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/phrase-grouper/README.ja.md"><img src="https://mailwoman.post/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/phrase-grouper/README.ko.md"><img src="https://mailwoman.post/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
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
- Individual rules (`scoreStreetPhrase`, `scoreLocalityPhrase`, `scoreVenuePhrase`, `scorePostcodePhrase`, `scoreRegionAbbreviation`, `scoreNumeric`, `scoreHyphenatedCompound`, and `tokenizeSegment`) are exported for direct use.

## Related

- [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core) — runtime pipeline coordinator that runs phrase grouping and grouper audit
- [`@mailwoman/kind-classifier`](https://www.npmjs.com/package/@mailwoman/kind-classifier) — classifies overall query kind
- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — supplies `computeQueryShape`
- [Mailwoman documentation](https://mailwoman.post)

## License

Dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`. Commercial licensing waives AGPL source-sharing obligations — see [mailwoman.post/license](https://mailwoman.post/license).
