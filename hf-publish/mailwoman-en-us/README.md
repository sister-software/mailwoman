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
  <a href="./README.md"><img src="https://mailwoman.post/img/badges/lang-en-active.svg" alt="English"></a>
  <a href="./README.de.md"><img src="https://mailwoman.post/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://mailwoman.post/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://mailwoman.post/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="https://mailwoman.post/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://mailwoman.post/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://mailwoman.post/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://mailwoman.post/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://mailwoman.post/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# Mailwoman — Neural Address Parser (v13.1.0)

Mailwoman is a calibrated, retrieval-augmented postal-address parser that runs in Node.js via `onnxruntime-node` and in browsers and Cloudflare Workers via Mailwoman's Rust `wasm32-simd128` kernel (`neural-infer-simd.wasm`). Release `v13.1.0` (`v9.5.0-bytestem-global-v095-s42`, seed 42, step 84,500) is the unified global multi-scale byte-CNN stem model trained across Latin, Cyrillic, Arabic, Indic, and all seven CJK corpora (Japan, South Korea, Taiwan, and China), extending `v0.9.4-compact` with `overture-places-in` (815,497 rows), `rendered-in-register` (23,612 rows), and rebuilt `osm-in` (57,169 rows) to lift India epoch draws 16.1x while keeping the 2-dim route-designator channel (`route.rca1`), CC0 QRank soft-target outcome supervision, `street-type-lexicon-v4.json`, and postcode anchor binaries for `de-de`, `es-es`, and `it-it`. It ships on npm as `@mailwoman/neural-weights-en-us@13.1.0` (the base global weights graph shared across Mailwoman's locale overlays).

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
| Release version | `13.1.0` (`v9.5.0-bytestem-global-v095-s42`, seed 42, step 84,500)                                                                                                                                                                           |
| Architecture    | Multi-scale byte-CNN stem (window 32, max length 128) + 8-layer RoPE/RelPos encoder (`h=512`, `8H`, `ffn=1536`) + layer-2 10-family SMEAR LoRA+FiLM conditioning + 2-dim route-designator channel (`route.rca1`)                             |
| Output heads    | 49-tag unified BIO head, joint linear-chain CRF (`crf-transitions.json`, default Viterbi decoder), semi-Markov span head (`semi-crf-transitions.json`, opt-in), 58-system address-system head, and CC0 QRank-supervised 6-class outcome head |
| Tokenizer       | None required (`encoder: "byte-stem"` over UTF-8 code-unit windows)                                                                                                                                                                          |
| Quantization    | ONNX int8 dynamic, opset 17                                                                                                                                                                                                                  |
| Int8 size       | 22,989,408 bytes (21.9 MiB)                                                                                                                                                                                                                  |
| FP32 size       | 90,623,521 bytes (86.4 MiB)                                                                                                                                                                                                                  |
| Int8 MD5        | `b57ed04a6ad1ad2e3c5d240a986e01a7`                                                                                                                                                                                                           |
| Int8 SHA-256    | `003cf2429eed56047308085b3baf49484d4340e958afb9117a80e65bf7c86de3`                                                                                                                                                                           |
| Training corpus | `v0.9.5-compact` (67,449,807 rows across 205 sources, 196 sources and 247 admitted countries drawn in epoch 0), 84,500 steps at batch 512, cosine schedule, trained from scratch                                                             |
| Provenance      | Run `mwrun_b4ee0eae73ac154482cb6acc`, provenance `mwprov_cc0e9d6f80915ae6731602fe` (parent fp32 `mwprov_2bb95f4d85165420cc5c4702`), grant `mtg_88553b5da439d4f8dc6c584a`                                                                     |

## Label set

The model emits 49 BIO labels (`O` plus `B-`/`I-` across 24 components):

`country`, `region`, `locality`, `dependent_locality`, `postcode`, `subregion`, `cedex`, `venue`, `street`, `house_number`, `street_prefix`, `street_suffix`, `unit`, `po_box`, `intersection_a`, `intersection_b`, `prefecture`, `municipality`, `district`, `block`, `sub_block`, `building_number`, `building_name`, `locality_unit`.

## Evaluation

All measurements below evaluate shipped `13.1.0` (int8) against published `13.0.0` (`v9.4.0` int8 byte-stem).

### Release requirements v25 confirmation set (20,574 verified-unseen rows)

- Lean 4 `mw-verify-verdict` certificate verified (`outcome: pass`, 17 of 17 checks pass, 0 fail, with 26 known-overlap rows excluded)
- Equal-country exact parse across the nine objective countries (8,975 verified-unseen rows): **98.60%** (vs 89.70% in 13.0.0, +8.91 pp, 95% Bonferroni CI [+8.44, +9.38], `pass`)
- Geocode outcome (8,975 verified-unseen rows): **84.88%** (vs 79.39% in 13.0.0, +5.49 pp, 95% Bonferroni CI [+4.84, +6.13], `pass`)
- Overall exact parse across all 20,574 verified-unseen confirmation rows: **99.29%** (vs 95.49% in 13.0.0, +3.80 pp, 800 fixed and 19 broken)

| Check / Country              | 13.0.0 → 13.1.0 |  Rows |
| ---------------------------- | --------------: | ----: |
| United States (`country-US`) |   96.8% → 96.7% | 1,000 |
| Italy (`country-IT`)         |   98.6% → 98.4% | 1,000 |
| India (`country-IN`, NHP)    |   16.6% → 97.0% |   978 |
| Spain (`country-ES`)         |   95.9% → 95.9% | 1,000 |
| France (`country-FR`)        |   99.7% → 99.7% | 1,000 |
| Germany (`country-DE`)       |   99.8% → 99.8% | 1,000 |
| GB (`country-GB`)            |   99.9% → 99.9% | 1,000 |
| AU / NZ                      | 100.0% → 100.0% | 1,997 |
| PO Box / CEDEX               | 99.85% → 99.80% | 4,000 |
| Venue + Unit                 | 99.49% → 99.31% | 1,749 |
| Country Token                | 99.94% → 99.98% | 4,850 |
| Postal Unit                  | 99.90% → 99.90% |   956 |

### Promotion battery (`v9.0.0-base`) and companion batteries

- Floors passed: **18 of 18** (`fr.postcode` **99.9%** vs 98.8% floor, `us.micro` **89.7%**, `us.postcode` **98.2%**, `us.locality` **90.2%**, `us.region` **92.4%**, `us.street` **79.5%**, `de.native_locality` **91.6%**)
- Perturbed messy-address benchmark (`arena.perturb`, 403 rows): **88.0%**
- French bare-street intact (`fr.bare_street_intact`): **100.0%**
- Famous places benchmark ([`sister-software/mailwoman-famous-places`](https://huggingface.co/datasets/sister-software/mailwoman-famous-places), 760 queries): **743 / 760** (97.76%, 0 regressions)
- Paired regression gauntlet (`1,107` counted cases): **1,046 / 1,107** counted (`13` fixed including `in-contrast-sector-street`, `12` broken, net **+1** over `13.0.0`'s `1,045 / 1,107`; `88` tracked newly-pass)
- India open-data NHP hospital benchmark (`n = 947`, bare `countryScope: "none"`): `mailwoman-plus-osm` `<= 1 km` **28.19%** (`267`), `<= 5 km` **72.44%** (`686`), `<= 25 km` **95.99%** (`909`), `0` empty, median `2.12 km`; `mailwoman-permissive` (zero OSM) `<= 1 km` **21.54%** (`204`), `<= 5 km` **69.17%** (`655`), `<= 25 km` **96.09%** (`910`), `0` empty, median `2.70 km`

## Known limitations

- **Reported v25 confirmation losses against 13.0.0 (all inside registered thresholds)**: `country-IT` exact parse moves from 98.60% to 98.40% (0 fixed / 2 broken across 1,000 rows; `IT` geocode 98.50% to 98.40%), `venue_unit` moves from 99.49% to 99.31% (1 fixed / 4 broken across 1,749 rows), `country-US` moves from 96.80% to 96.70% (0 fixed / 1 broken across 1,000 rows), `po_box_cedex` moves from 99.85% to 99.80% (3 fixed / 5 broken across 2,500 `invented-po-box-cedex` rows), and `FR` geocode moves from 95.30% to 95.20% (FR exact parse flat at 99.70%).
- **Bare street names and city-region homographs**: short, context-free strings such as `Unter den Linden` or `Zurich, Switzerland` can swap `street`/`locality`/`region` labels.
- **Chinese, Japanese, and Korean addresses**: `13.1.0` parses native JP, KR, TW, and CN addresses directly on the unified `byte-stem` graph without requiring `@mailwoman/neural-weights-cjk`.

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

The training corpus `v0.9.5-compact` combines open national address registers, OpenAddresses subsets, BAN (Licence Ouverte 2.0), OS Open Names (OGL-UK-3.0), TIGER/Line (US public domain), Who's On First, Overture Maps (including `overture-places-in` across India), Japanese/Korean/Taiwanese public address and business registers (`overture-jp`, `houjin-jp`, `juso-kr`, `localdata-kr`, `overture-tw`, `gcis-tw`), Chinese organizational unit patterns (`coarse-placer-cn-units`), South and Southeast Asian register extracts (`rendered-in-register`, `rendered-pk-register`, `rendered-bd-register`, `rendered-vn-register`), `fragment-street-locality` across 35 countries, and OpenStreetMap extracts. Full per-source attributions appear in [`LICENSE`](./LICENSE) and [`PROVENANCE.json`](./PROVENANCE.json).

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
  version = {13.1.0},
  url = {https://github.com/sister-software/mailwoman},
  license = {AGPL-3.0-only OR LicenseRef-Commercial}
}
```
