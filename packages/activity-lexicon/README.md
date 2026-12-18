# @mailwoman/activity-lexicon

Map everyday search phrases like `"pick up a prescription"` to stable activity concepts like `obtain_medication`, complete with locale scope and verifiable provenance. Every entry ships audited against its source record, so recognition stays predictable across regions.

## Install

```sh
npm install @mailwoman/activity-lexicon
```

## Quick start

```ts
import { normalizeActivityPhrase, readActivityLexicon, resolveActivityPhraseLocale } from "@mailwoman/activity-lexicon"

const lexicon = await readActivityLexicon()
const query = normalizeActivityPhrase("Pick Up A Prescription")

const match = lexicon.phrases.find(
	(entry) => normalizeActivityPhrase(entry.phrase) === query && resolveActivityPhraseLocale(entry, "en-US")
)
// { phrase: "pick up a prescription", activity: "obtain_medication", … }
```

## Included APIs

- `readActivityLexicon()` loads and audits the bundled lexicon, refusing entries that lack a checkable attestation.
- `normalizeActivityPhrase(phrase)` applies NFKC normalization, whitespace collapsing, and lowercasing for consistent lookup.
- `resolveActivityPhraseLocale(entry, locale)` matches an entry's locale restrictions against a BCP 47 tag.
- `auditActivityLexicon(lexicon)` validates custom or extended lexicon files before loading them at runtime.

This package covers phrase recognition only. Which establishment types afford an activity in each country lives in [`@mailwoman/geographic-model`](https://www.npmjs.com/package/@mailwoman/geographic-model), and venue nouns live in [`@mailwoman/poi-taxonomy`](https://www.npmjs.com/package/@mailwoman/poi-taxonomy).

## License

Dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`. Commercial licensing waives AGPL source-sharing obligations — see [mailwoman.post/license](https://mailwoman.post/license).
