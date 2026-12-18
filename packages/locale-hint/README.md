<p align="center">
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/locale-hint/README.md"><img src="https://img.shields.io/badge/lang-English-1d40bc?style=flat-square" alt="English"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/locale-hint/README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/locale-hint/README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/locale-hint/README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/locale-hint/README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/locale-hint/README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/locale-hint/README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/locale-hint/README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/locale-hint/README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/locale-hint/README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/locale-hint/README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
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
