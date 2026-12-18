# @mailwoman/locale-hint

Fast, dictionary-free locale detection for address queries. Derive a ranked `LocaleHint` from script composition, postcode formats, and caller preferences without loading place-name dictionaries.

## Install

```sh
npm install @mailwoman/locale-hint @mailwoman/postcode
```

## Quick start

```ts
import { detectLocale } from "@mailwoman/locale-hint"
import { computeQueryShape } from "@mailwoman/postcode/recognizer/query-shape"

const shape = computeQueryShape("10 Downing Street, London SW1A 2AA")
const hint = detectLocale(shape)

console.log(hint.locale) // "en-GB"
console.log(hint.confidence, hint.source)
console.log(hint.alternatives)
```

## How precedence works

`detectLocale(shape, opts?)` runs synchronously and returns a `LocaleHint` containing the selected `locale`, `confidence`, ranked `alternatives`, detected `script` shares, and `source`:

1. **Explicit caller hint (`opts.hint`):** Always wins with `source: "caller"` and confidence `1`, while still populating `alternatives` from the input's structure.
2. **Environment locale (`opts.environmentLocale`):** Wins with `source: "environment"` when no explicit hint is passed.
3. **Structural detection:** Scores non-Latin scripts (`scoreByScript`) and distinctive postcode shapes (`scoreByPostcode`).
4. **Machine fallback (`opts.machinePreferences`):** Applies only when no script or postcode evidence matched.

## Exports

- `detectLocale(shape, opts?)` — primary synchronous detector returning `LocaleHint`
- `scoreByScript(shape)` — script-based locale candidate scorer
- `scoreByPostcode(shape)` — postcode-format locale candidate scorer
- `scoreFallback(shape)` — default fallback candidate scorer

## Related

- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — `computeQueryShape` produces the `QueryShape` input
- [`@mailwoman/kind-classifier`](https://www.npmjs.com/package/@mailwoman/kind-classifier) — classifies query kind from normalized input and `QueryShape`
- [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core) — `LocaleHint` type and pipeline coordinator
- [Mailwoman documentation](https://mailwoman.post)

## License

Dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`. Commercial licensing waives AGPL source-sharing obligations — see [mailwoman.post/license](https://mailwoman.post/license).
