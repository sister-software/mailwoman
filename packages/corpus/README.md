<p align="center">
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/corpus/README.md"><img src="https://img.shields.io/badge/lang-English-1d40bc?style=flat-square" alt="English"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/corpus/README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/corpus/README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/corpus/README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/corpus/README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/corpus/README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/corpus/README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/corpus/README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/corpus/README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/corpus/README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/corpus/README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/corpus

Build character-aligned BIO sequence-labeling datasets for training postal-address parsers. This package unifies country address adapters, synthetic stress generators, license-policy checks, and a global address-source register in one pipeline.

## Install

```sh
npm install @mailwoman/corpus
```

## Quick start

```ts
import { buildCorpus, RECIPES_BY_NAME, runAdapter } from "@mailwoman/corpus"
import { readAddressSourceRegister } from "@mailwoman/corpus/source-register"
import type { CanonicalRow, LabeledRow } from "@mailwoman/corpus/types"
import { alignRow } from "@mailwoman/corpus/utils"
```

Run fetches and synthetic recipes through the [`mailwoman`](https://www.npmjs.com/package/mailwoman) CLI:

```sh
mailwoman corpus fetch geonames-postal
mailwoman corpus recipe boundary-stress --count 10000 --out /tmp/boundary-stress.jsonl
```

## Supported source families

| Source             | Role                                                                                           |
| ------------------ | ---------------------------------------------------------------------------------------------- |
| National registers | Authoritative government address datasets such as France BAN, Australia G-NAF, and Korea Juso. |
| OpenAddresses      | Open government address-point catalogs across dozens of jurisdictions.                         |
| US NAD             | US National Address Database records.                                                          |
| libpostal          | Multilingual street, place, and postal component dictionaries.                                 |
| Overture Maps      | Global address theme extracts.                                                                 |
| Synthetic recipes  | Generated boundary-stress, order-variant, and casing-variation training rows.                  |
| OpenStreetMap      | Optional ODbL extracts excluded automatically under share-alike-free policies.                 |

## Key capabilities

- **Character-offset BIO alignment (`alignRow`):** Aligns component spans against raw address strings rather than normalized copies, quarantining rows that fail alignment instead of emitting noisy labels.
- **Source provenance and roles:** Stamps every row with `SourceProvenance` (`source`, `source_id`, `corpus_version`, `license`) and an explicit `AddressRole` (premise, mailing, facility, practice, or registered office).
- **License-policy enforcement:** Evaluates recorded SPDX license expressions at build time so `--license-policy share-alike-free` blocks share-alike or ambiguous grants before rows enter training splits.
- **Global address-source register (`@mailwoman/corpus/source-register`):** Tracks 250 ISO jurisdictions and hundreds of candidate address sources with auditable `ingestEligibilityProblems()` checks.
- **Public-structures ingestion:** Supplies official facility and post-office lists for `mailwoman gazetteer build structures`.

## Related packages

- [`@mailwoman/neural`](https://www.npmjs.com/package/@mailwoman/neural) loads and runs trained address-parser models.
- [`@mailwoman/gazetteer`](https://www.npmjs.com/package/@mailwoman/gazetteer) builds administrative, postcode, and POI databases.
- [`mailwoman`](https://www.npmjs.com/package/mailwoman) provides the full CLI and parsing library.

## License

Dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`. Commercial licensing waives AGPL source-sharing obligations — see [mailwoman.post/license](https://mailwoman.post/license).
