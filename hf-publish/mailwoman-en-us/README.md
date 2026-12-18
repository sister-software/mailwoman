---
license: agpl-3.0
language:
  - en
  - fr
  - de
  - es
  - it
  - pt
  - nl
  - pl
  - ru
  - ar
  - hi
  - ja
  - ko
  - zh
library_name: onnxruntime
pipeline_tag: token-classification
tags:
  - address-parsing
  - ner
  - token-classification
  - sequence-tagging
  - onnx
  - webassembly
  - mailwoman
  - byte-cnn
  - crf
  - geocoding
datasets:
  - sister-software/mailwoman-osm-training-extract
metrics:
  - accuracy
  - f1
---

<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-1d40bc?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# Mailwoman — Neural Address Parser (v12.6.0)

Mailwoman is a calibrated, retrieval-augmented postal-address parser that runs in Node.js via `onnxruntime-node` and in browsers and Cloudflare Workers via Mailwoman's Rust `wasm32-simd128` kernel (`neural-infer-simd.wasm`). Release `v12.6.0` (`v9.4.0-bytestem-global-v094-s42`, seed 42, step 80,000) is the unified global multi-scale byte-CNN stem model trained across Latin, Cyrillic, Arabic, Indic, and all seven CJK corpora (Japan, South Korea, Taiwan, and China), extending `v0.9.3-compact` with rebuilt South Asian register extracts (`rendered-pk-register` and `rendered-bd-register`), new `rendered-vn-register`, and `fragment-street-locality` across 35 countries while keeping the 2-dim route-designator channel (`route.rca1`), CC0 QRank soft-target outcome supervision, `street-type-lexicon-v4.json`, and postcode anchor binaries for `de-de`, `es-es`, and `it-it`. It ships on npm as `@mailwoman/neural-weights-en-us@12.6.0` (the base global weights graph shared across Mailwoman's locale overlays).

- **Live browser demo (parse-only)**: https://huggingface.co/spaces/sister-software/mailwoman
- **Full geocoder and map**: https://earth.mailwoman.post
- **Documentation**: https://mailwoman.post/docs
- **Source code**: https://github.com/sister-software/mailwoman
- **npm packages**: [`mailwoman`](https://www.npmjs.com/package/mailwoman), [`@mailwoman/neural-weights-en-us`](https://www.npmjs.com/package/@mailwoman/neural-weights-en-us)
- **License**: `AGPL-3.0-only OR LicenseRef-Commercial` (see the [License](#license) section and [`LICENSE`](./LICENSE))

## Usage

### Node.js

```sh
npm install mailwoman @mailwoman/neural-weights-en-us
```

```js
import { AddressParser } from "mailwoman"

const parser = await AddressParser.create()
const result = await parser.parse("350 5th Ave, New York, NY 10118")
console.log(result.components)
```

### Browser (Rust `wasm32-simd128` kernel, loading directly from Hugging Face)

```js
import { decodeAsJSON } from "@mailwoman/core/decoder"
import { loadNeuralClassifierFromURLs } from "@mailwoman/neural/web/loader"

const base = "https://huggingface.co/sister-software/mailwoman-en-us/resolve/main"
const { classifier, release } = await loadNeuralClassifierFromURLs({
	modelURL: `${base}/model.mwn1`,
	modelCardURL: `${base}/model-card.json`,
	postcodeBinaryURLs: [`${base}/postcode-us.bin`],
	postcodePrefixURLs: [`${base}/postcode-prefix-us.bin`],
	pairIndexURLs: [`${base}/pair-index-us.bin`],
	country: "US",
})

const tree = await classifier.parse("350 5th Ave, New York, NY 10118")
console.log(decodeAsJSON(tree))
await release()
```

The loader reads `crf-transitions.json`, `semi-crf-transitions.json`, `anchor-lexicon-v1.json`, `country-surface-lexicon-v1.json`, `street-type-lexicon-v4.json`, and `locality-surface-lexicon-v7.json` beside `model.onnx`.

## Model details

| Field           | Value                                                                                                                                                                                                                                        |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Release version | `12.6.0` (`v9.4.0-bytestem-global-v094-s42`, seed 42, step 80,000)                                                                                                                                                                           |
| Architecture    | Multi-scale byte-CNN stem (window 32, max length 128) + 8-layer RoPE/RelPos encoder (`h=512`, `8H`, `ffn=1536`) + layer-2 10-family SMEAR LoRA+FiLM conditioning + 2-dim route-designator channel (`route.rca1`)                             |
| Output heads    | 49-tag unified BIO head, joint linear-chain CRF (`crf-transitions.json`, default Viterbi decoder), semi-Markov span head (`semi-crf-transitions.json`, opt-in), 58-system address-system head, and CC0 QRank-supervised 6-class outcome head |
| Tokenizer       | None required (`encoder: "byte-stem"` over UTF-8 code-unit windows)                                                                                                                                                                          |
| Quantization    | ONNX int8 dynamic, opset 17                                                                                                                                                                                                                  |
| Int8 size       | 22,989,408 bytes (21.9 MiB)                                                                                                                                                                                                                  |
| FP32 size       | 90,623,521 bytes (86.4 MiB)                                                                                                                                                                                                                  |
| Int8 MD5        | `6ee0bf2f1be5ced46854522a35051d41`                                                                                                                                                                                                           |
| Int8 SHA-256    | `fa1ed5327e8ebee8a9c2eacc171dd259570cd9d88b8baeabd09ce26bf4d9e54e`                                                                                                                                                                           |
| Training corpus | `v0.9.4-compact` (66,612,660 rows across 203 sources, 194 sources and 247 admitted countries drawn in epoch 0), 80,000 steps at batch 512, cosine schedule, trained from scratch                                                             |
| Provenance      | Run `mwrun_88596073f409adcce86edc52`, provenance `mwprov_f8578f98f7556153f456a6ee` (parent fp32 `mwprov_570fabbfa37f2bfec8148f63`), grant `mtg_88553b5da439d4f8dc6c584a`                                                                     |

## Label set

The model emits 49 BIO labels (`O` plus `B-`/`I-` across 24 components):

`country`, `region`, `locality`, `dependent_locality`, `postcode`, `subregion`, `cedex`, `venue`, `street`, `house_number`, `street_prefix`, `street_suffix`, `unit`, `po_box`, `intersection_a`, `intersection_b`, `prefecture`, `municipality`, `district`, `block`, `sub_block`, `building_number`, `building_name`, `locality_unit`.

## Evaluation

All measurements below evaluate shipped `12.6.0` (int8) against published `12.2.0` (int8 byte-stem).

### Release requirements v24 confirmation set (20,464 verified-unseen rows)

- Lean 4 `mw-verify-verdict` certificate verified (`outcome: pass`, 17 of 17 checks pass, 0 fail, with 10 known-overlap rows excluded)
- Equal-country exact parse across the nine objective countries (8,623 verified-unseen rows): **98.07%** (vs 98.07% in 12.2.0, −0.00 pp, 95% Bonferroni CI [−0.39, +0.39], `pass`)
- Geocode outcome (8,623 verified-unseen rows): **85.95%** (vs 86.06% in 12.2.0, −0.11 pp, 95% Bonferroni CI [−0.42, +0.19], `pass`)
- Overall exact parse across all 20,464 verified-unseen confirmation rows: **99.19%** (20,299 / 20,464 vs 99.22% / 20,304 in 12.2.0, 19 fixed and 24 broken)

| Check / Country              | 12.2.0 → 12.6.0 |  Rows |
| ---------------------------- | --------------: | ----: |
| United States (`country-US`) |   96.5% → 96.5% | 1,000 |
| Italy (`country-IT`)         |   98.5% → 98.6% | 1,000 |
| India (`country-IN`)         |   92.4% → 93.2% |   632 |
| Spain (`country-ES`)         |   95.6% → 94.7% | 1,000 |
| France (`country-FR`)        |   99.9% → 99.9% | 1,000 |
| Germany (`country-DE`)       |   99.9% → 99.9% | 1,000 |
| GB / AU                      | 100.0% → 100.0% | 2,000 |
| New Zealand (`country-NZ`)   |   99.8% → 99.8% |   991 |
| PO Box / CEDEX               | 99.90% → 99.90% | 4,000 |
| Venue + Unit                 | 99.60% → 99.49% | 1,762 |
| Country Token                | 99.96% → 99.94% | 5,079 |
| Postal Unit                  | 99.90% → 100.0% |   956 |

### Promotion battery (`v9.0.0-base`) and companion batteries

- Floors passed: **18 of 18** (`fr.postcode` **99.9%** vs 98.8% floor, `us.micro` **90.0%**, `us.postcode` **98.1%**, `us.locality` **91.0%**, `us.region` **93.4%**, `us.street` **79.4%**)
- Perturbed messy-address benchmark (`arena.perturb`, 403 rows): **88.0%**
- French bare-street intact (`fr.bare_street_intact`): **100.0%**
- Famous places benchmark ([`sister-software/mailwoman-famous-places`](https://huggingface.co/datasets/sister-software/mailwoman-famous-places), 760 queries): **743 / 760** (97.76%, +2 fixes on `Eldgjá` and `Астана`, 0 regressions)
- Paired regression gauntlet (`1,341` cases): **1,117 / 1,341** (`1,023 / 1,085` counted and `94` tracked, net **+6** over `12.2.0`'s `1,111 / 1,341`)
- Paired Option 2 target panels (`PK`, `VN`, `BD`, `S8_street_no_hn`, `n = 1,958`): `<= 100 m` **53.06% → 55.06%** (`+70 / −31`), `<= 1 km` **74.16% → 77.17%** (`+98 / −39`; `PK` Tier A1 `+5.50 pp`, `S8_street_no_hn` `+4.29 pp`), `<= 5 km` **82.38% → 84.32%**

## Known limitations

- **Reported v24 confirmation losses against 12.2.0 (all inside registered thresholds)**: `country-ES` exact parse moves from 95.60% to 94.70% (led by `es-navarra` 96.88% to 94.06% with 9 breaks and 0 fixes; `ES` geocode rose from 92.60% to 92.70%), `IN` unhinted geocode moves from 80.54% to 79.11% (−1.42 pp across 632 rows, while hinted `IN` exact parse rose from 92.41% to 93.20%), `venue_unit` moves from 99.60% to 99.49% (3 fixed / 5 broken across 1,762 rows), and `country_token` moves from 99.96% to 99.94% (0 fixed / 1 break across 5,079 rows).
- **Bare street names and city-region homographs**: short, context-free strings such as `Unter den Linden` or `Zurich, Switzerland` can swap `street`/`locality`/`region` labels.
- **Chinese, Japanese, and Korean addresses**: `12.6.0` parses native JP, KR, TW, and CN addresses directly on the unified `byte-stem` graph without requiring `@mailwoman/neural-weights-cjk`.

## Files

| File                                                             | Purpose                                                                                  |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `model.onnx`                                                     | Int8 dynamic quantized byte-stem ONNX classifier                                         |
| `model-card.json`                                                | Machine-readable card (`labels`, `requires`, `address_systems`, `outcomes`, `files_md5`) |
| `crf-transitions.json`                                           | Linear-chain CRF transition matrix for Viterbi decoding                                  |
| `semi-crf-transitions.json`                                      | Semi-Markov CRF transition matrix for opt-in span decoding                               |
| `grammar-families.json`                                          | Grammar family table for SMEAR LoRA+FiLM conditioning                                    |
| `anchor-lexicon-v1.json`                                         | Gazetteer anchor soft-feed lexicon                                                       |
| `country-surface-lexicon-v1.json`                                | Country surface soft-feed lexicon                                                        |
| `street-type-lexicon-v4.json`                                    | Street-type evidence lexicon                                                             |
| `locality-surface-lexicon-v7.json`                               | Locality-surface evidence lexicon                                                        |
| `postcode-us.bin`, `postcode-prefix-us.bin`, `pair-index-us.bin` | US retrieval soft-feed binaries                                                          |
| `LICENSE`                                                        | Full dual-license notice and training data attributions                                  |
| `PROVENANCE.json`                                                | Artifact digests, attribution entries, and recorded gaps                                 |

## Training data and ODbL 1.0 offer

The training corpus `v0.9.4-compact` combines open national address registers, OpenAddresses subsets, BAN (Licence Ouverte 2.0), OS Open Names (OGL-UK-3.0), TIGER/Line (US public domain), Who's On First, Overture Maps, Japanese/Korean/Taiwanese public address and business registers (`overture-jp`, `houjin-jp`, `juso-kr`, `localdata-kr`, `overture-tw`, `gcis-tw`), Chinese organizational unit patterns (`coarse-placer-cn-units`), rebuilt South and Southeast Asian register extracts (`rendered-pk-register`, `rendered-bd-register`, `rendered-vn-register`), `fragment-street-locality` across 35 countries, and OpenStreetMap extracts. Full per-source attributions appear in [`LICENSE`](./LICENSE) and [`PROVENANCE.json`](./PROVENANCE.json).

- **OpenStreetMap attribution**: © OpenStreetMap contributors, licensed under the [Open Database License (ODbL) 1.0](https://opendatacommons.org/licenses/odbl/1-0/).
- **ODbL 1.0 section 4.6(a) offer**: the OpenStreetMap-derived training extracts are published in machine-readable Parquet form at [`sister-software/mailwoman-osm-training-extract`](https://huggingface.co/datasets/sister-software/mailwoman-osm-training-extract).

## License

This model is dual-licensed under **`AGPL-3.0-only OR LicenseRef-Commercial`**. Hugging Face YAML metadata accepts a single primary license identifier (`license: agpl-3.0`); the commercial license option granted by Nirrius LLC (d/b/a Sister Software) applies as stated in [`LICENSE`](./LICENSE).

- Open-source terms: https://github.com/sister-software/mailwoman/blob/main/LICENSE.md
- Commercial terms: https://mailwoman.post/license/terms/commercial-2027-01

Third-party training data attributions and ODbL obligations remain governed by their respective licenses under both branches.

## Citation

```bibtex
@software{mailwoman2026,
  title = {Mailwoman: Neural Address Parser},
  author = {Ellis, Teffen and contributors},
  year = {2026},
  version = {12.6.0},
  url = {https://github.com/sister-software/mailwoman},
  license = {AGPL-3.0-only OR LicenseRef-Commercial}
}
```
