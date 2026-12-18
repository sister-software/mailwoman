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
