<p align="center">
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/normalize/README.md"><img src="https://img.shields.io/badge/lang-English-1d40bc?style=flat-square" alt="English"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/normalize/README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/normalize/README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/normalize/README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/normalize/README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/normalize/README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/normalize/README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/normalize/README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/normalize/README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/normalize/README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/normalize/README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/normalize

Deterministic text normalization for postal addresses. Clean Unicode forms, punctuation, CJK characters, comma spacing, and whitespace while keeping an exact `offsetMap` back to the original string.

## Install

```sh
npm install @mailwoman/normalize
```

## Quick start

```ts
import { normalize } from "@mailwoman/normalize"

const result = normalize("123  Main   St.,Mountain View")
console.log(result.normalized) // "123 Main St., Mountain View"
console.log(result.offsetMap[4]) // 5 (character index in raw input)
```

Every transform updates `offsetMap` so downstream tokenizers and parsers always report spans in the caller's original text.

## Transforms

`normalize(raw, opts?)` composes pure, deterministic passes in order:

| Pass                                           | Default | What it does                                                                             |
| ---------------------------------------------- | ------- | ---------------------------------------------------------------------------------------- |
| Unicode NFC (`applyNFC`)                       | On      | Canonical Unicode composition (`skipNFC: true` disables)                                 |
| CJK normalization (`applyCjkNormalization`)    | On      | Folds full-width ASCII and ideographic spaces, and handles the Japanese `〒` postal mark |
| Punctuation (`applyPunctuation`)               | On      | Normalizes smart quotes and dashes while preserving apostrophes                          |
| Comma spacing                                  | On      | Inserts a space after a comma joined directly to text                                    |
| Whitespace (`collapseWhitespace`)              | On      | Collapses repeated spaces, tabs, and non-breaking spaces, and trims ends                 |
| Abbreviation expansion (`expandAbbreviations`) | Opt-in  | Expands standard street and directional abbreviations when `expandAbbreviations: true`   |
| Case folding                                   | Opt-in  | Applies locale-aware lowercasing when `caseFold: true`                                   |

You can also import individual transforms (`applyNFC`, `applyCjkNormalization`, `applyPunctuation`, `collapseWhitespace`, `expandAbbreviations`) and offset utilities (`composeMaps`, `identityMap`) directly from `@mailwoman/normalize`.

## Related

- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — structural query shape and postcode analysis
- [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core) — staged runtime pipeline coordinator
- [Mailwoman documentation](https://mailwoman.post)

## License

Dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`. Commercial licensing waives AGPL source-sharing obligations — see [mailwoman.post/license](https://mailwoman.post/license).
