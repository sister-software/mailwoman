<p align="center">
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/dictionaries/README.md"><img src="https://mailwoman.post/img/badges/lang-en-active.svg" alt="English"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/dictionaries/README.de.md"><img src="https://mailwoman.post/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/dictionaries/README.es.md"><img src="https://mailwoman.post/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/dictionaries/README.fr.md"><img src="https://mailwoman.post/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/dictionaries/README.it.md"><img src="https://mailwoman.post/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/dictionaries/README.pt-BR.md"><img src="https://mailwoman.post/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/dictionaries/README.ar.md"><img src="https://mailwoman.post/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/dictionaries/README.zh-Hans.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/dictionaries/README.zh-Hant.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/dictionaries/README.ja.md"><img src="https://mailwoman.post/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/dictionaries/README.ko.md"><img src="https://mailwoman.post/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/dictionaries

Access bundled multilingual address dictionaries and per-country postal metadata from Node without managing upstream downloads. Resolve dictionary file paths directly or read language-specific stopwords with one function call.

## Install

```sh
npm install @mailwoman/dictionaries
```

## Quick start

```ts
import { readLibPostalSingleWordStopwords, resourceDictionaryPath, sslAddressSpecsPath } from "@mailwoman/dictionaries"

const stopwords = await readLibPostalSingleWordStopwords("fr")
// Set { "la", "le", "des", … }

const streetTypesFile = resourceDictionaryPath("libpostal", "en", "street_types.txt")
const countryMetadataDir = sslAddressSpecsPath().toString()
```

## Bundled data

- **libpostal dictionaries** — per-language street types, directionals, unit terms, and stopwords under `libpostal`.
- **Google libaddressinput metadata** — per-country address format and postal-code specs via `sslAddressSpecsPath()`.
- **Curated reference tables** — supplemental postal and place-name tables under `internal`.

All path helpers resolve through the package manifest, so paths work identically in local checkouts and installed `node_modules`.

## Data attribution

- [libpostal](https://github.com/openvenues/libpostal) dictionaries — MIT (© 2015 openvenues).
- Google [libaddressinput](https://github.com/google/libaddressinput) address metadata — Apache-2.0.
- [Who's On First](https://whosonfirst.org/) derived reference tables — see [whosonfirst.org/docs/licenses](https://www.whosonfirst.org/docs/licenses/).

## License

Dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`. Commercial licensing waives AGPL source-sharing obligations — see [mailwoman.post/license](https://mailwoman.post/license).
