<p align="center">
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/locale-hint/README.md"><img src="https://mailwoman.post/img/badges/lang-en-active.svg" alt="English"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/locale-hint/README.de.md"><img src="https://mailwoman.post/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/locale-hint/README.es.md"><img src="https://mailwoman.post/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/locale-hint/README.fr.md"><img src="https://mailwoman.post/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/locale-hint/README.it.md"><img src="https://mailwoman.post/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/locale-hint/README.pt-BR.md"><img src="https://mailwoman.post/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/locale-hint/README.ar.md"><img src="https://mailwoman.post/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/locale-hint/README.zh-Hans.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/locale-hint/README.zh-Hant.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/locale-hint/README.ja.md"><img src="https://mailwoman.post/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/locale-hint/README.ko.md"><img src="https://mailwoman.post/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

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
