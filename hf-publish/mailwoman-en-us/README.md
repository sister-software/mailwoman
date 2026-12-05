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

# Mailwoman — Neural Address Parser (v12.2.0)

Mailwoman is a calibrated, retrieval-augmented postal-address parser that runs in Node.js via `onnxruntime-node` and in browsers and Cloudflare Workers via Mailwoman's Rust `wasm32-simd128` kernel (`neural-infer-simd.wasm`). Release `v12.2.0` (`v9.3.0-bytestem-global-v093-s42`, seed 42, step 80,000) is the unified global multi-scale byte-CNN stem model trained across Latin, Cyrillic, Arabic, Indic, and all seven CJK corpora (Japan, South Korea, Taiwan, and China), adding the 2-dim route-designator channel (`route.rca1`), CC0 QRank soft-target outcome supervision, `street-type-lexicon-v4.json`, rebuilt US NAD without stale thoroughfare `street_prefix` rows, and postcode anchor binaries for `de-de`, `es-es`, and `it-it`. It ships on npm as `@mailwoman/neural-weights-en-us@12.2.0` (the base global weights graph shared across Mailwoman's locale overlays).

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
| Release version | `12.2.0` (`v9.3.0-bytestem-global-v093-s42`, seed 42, step 80,000)                                                                                                                                                                           |
| Architecture    | Multi-scale byte-CNN stem (window 32, max length 128) + 8-layer RoPE/RelPos encoder (`h=512`, `8H`, `ffn=1536`) + layer-2 10-family SMEAR LoRA+FiLM conditioning + 2-dim route-designator channel (`route.rca1`)                             |
| Output heads    | 49-tag unified BIO head, joint linear-chain CRF (`crf-transitions.json`, default Viterbi decoder), semi-Markov span head (`semi-crf-transitions.json`, opt-in), 58-system address-system head, and CC0 QRank-supervised 6-class outcome head |
| Tokenizer       | None required (`encoder: "byte-stem"` over UTF-8 code-unit windows)                                                                                                                                                                          |
| Quantization    | ONNX int8 dynamic, opset 17                                                                                                                                                                                                                  |
| Int8 size       | 22,989,408 bytes (21.9 MiB)                                                                                                                                                                                                                  |
| FP32 size       | 90,623,521 bytes (86.4 MiB)                                                                                                                                                                                                                  |
| Int8 MD5        | `2eef55657e38234e7455e825d5cbc943`                                                                                                                                                                                                           |
| Int8 SHA-256    | `bd0adb89882c2fffeae3367f7426af3f787c38d921acb0e3556c7e18e0bd2267`                                                                                                                                                                           |
| Training corpus | `v0.9.3-compact` (66,525,522 rows across 201 sources, 192 sources and 247 admitted countries drawn in epoch 0), 80,000 steps at batch 512, cosine schedule, trained from scratch                                                             |
| Provenance      | Run `mwrun_466cd8b5b531916388c4d76b`, provenance `mwprov_0b2b6b2133d8dd22ac54596d`, grant `mtg_88553b5da439d4f8dc6c584a`                                                                                                                     |

## Label set

The model emits 49 BIO labels (`O` plus `B-`/`I-` across 24 components):

`country`, `region`, `locality`, `dependent_locality`, `postcode`, `subregion`, `cedex`, `venue`, `street`, `house_number`, `street_prefix`, `street_suffix`, `unit`, `po_box`, `intersection_a`, `intersection_b`, `prefecture`, `municipality`, `district`, `block`, `sub_block`, `building_number`, `building_name`, `locality_unit`.

## Evaluation

All measurements below evaluate shipped `12.2.0` (int8) against published `12.1.0` (int8 byte-stem).

### Release requirements v23 confirmation set (17,831 verified-unseen rows)

- Lean 4 certificate verified (`outcome: pass`, 17 of 17 checks pass, 0 fail, with 1 known-overlap US row excluded)
- Equal-country exact parse across the nine objective countries (8,631 verified-unseen rows): **98.60%** (vs 98.49% in 12.1.0, +0.11 pp, 95% Bonferroni CI [−0.31, +0.52], `pass`)
- Geocode outcome (8,631 verified-unseen rows): **95.89%** (vs 95.09% in 12.1.0, +0.80 pp, 95% Bonferroni CI [+0.43, +1.17], 87 fixed and 15 broken, `pass`)
- Overall exact parse across all 17,831 verified-unseen confirmation rows: **99.23%** (17,693 / 17,831 vs 99.17% / 17,683 in 12.1.0, 38 fixed and 28 broken)

| Check / Country              | 12.1.0 → 12.2.0 |  Rows |
| ---------------------------- | --------------: | ----: |
| United States (`country-US`) |   98.1% → 99.6% |   999 |
| Italy (`country-IT`)         |   99.2% → 99.4% | 1,000 |
| India (`country-IN`)         |   93.0% → 92.4% |   632 |
| Spain (`country-ES`)         |   96.4% → 96.3% | 1,000 |
| France (`country-FR`)        |   99.8% → 99.8% | 1,000 |
| Germany (`country-DE`)       |   99.9% → 99.9% | 1,000 |
| GB / AU / NZ                 | 100.0% → 100.0% | 3,000 |
| PO Box / CEDEX               | 99.83% → 99.80% | 4,000 |
| Venue + Unit                 | 98.80% → 98.80% | 1,501 |
| Country Token                | 99.59% → 99.56% | 2,699 |
| Postal Unit                  | 99.79% → 99.79% |   956 |

### Promotion battery (`v9.0.0-base`) and seven-board CJK parity

- Floors passed: **18 of 18** (`fr.postcode` **99.8%** vs 98.8% floor, `us.micro` **90.3%**, `us.postcode` **97.9%**, `us.locality` **90.9%**, `us.region` **93.6%**, `us.street` **81.0%**)
- Perturbed messy-address benchmark (`arena.perturb`, 403 rows): **89.0%**
- French bare-street intact (`fr.bare_street_intact`): **100.0%**
- Famous places benchmark ([`sister-software/mailwoman-famous-places`](https://huggingface.co/datasets/sister-software/mailwoman-famous-places), 760 queries): **741 / 760** (97.5%)
- Seven-board CJK parity (direct `byte-stem` inference): JP 94.22% (18,843 / 20,000; +1,125 kana gold-exact), JP registry 100.00% across all 7 tags (3,193 rows), KR 89.02% (17,804 / 20,000; +2,196 gold-exact), KR registry 91.65% (3,228 / 3,522), TW 89.45% (17,889 / 20,000; +2,110 gold-exact), TW registry 100.00% across all 6 tags (8,164 rows), CN 14 / 14 `dependent_locality` and `locality_unit`.

## Known limitations

- **Reported v23 confirmation losses against 12.1.0 (all inside registered minimums)**: `country-IN` moves from 93.04% to 92.41% (6 fixed, 10 broken across 632 rows, geocode flat at 529 / 632), `country-ES` moves from 96.40% to 96.30% (8 fixed, 9 broken across 1,000 rows, geocode flat at 934 / 1,000), `po_box_cedex` moves from 99.83% to 99.80%, and `country_token` moves from 99.59% to 99.56%.
- **Bare street names and city-region homographs**: short, context-free strings such as `Unter den Linden` or `Zurich, Switzerland` can swap `street`/`locality`/`region` labels.
- **Chinese, Japanese, and Korean addresses**: `12.2.0` parses native JP, KR, TW, and CN addresses directly on the unified `byte-stem` graph without requiring `@mailwoman/neural-weights-cjk`.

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

The training corpus `v0.9.3-compact` combines open national address registers, OpenAddresses subsets, BAN (Licence Ouverte 2.0), OS Open Names (OGL-UK-3.0), TIGER/Line (US public domain), Who's On First, Overture Maps, Japanese/Korean/Taiwanese public address and business registers (`overture-jp`, `houjin-jp`, `juso-kr`, `localdata-kr`, `overture-tw`, `gcis-tw`), Chinese organizational unit patterns (`coarse-placer-cn-units`), and OpenStreetMap extracts. Full per-source attributions appear in [`LICENSE`](./LICENSE) and [`PROVENANCE.json`](./PROVENANCE.json).

- **OpenStreetMap attribution**: © OpenStreetMap contributors, licensed under the [Open Database License (ODbL) 1.0](https://opendatacommons.org/licenses/odbl/1-0/).
- **ODbL 1.0 section 4.6(a) offer**: the OpenStreetMap-derived training extracts are published in machine-readable Parquet form at [`sister-software/mailwoman-osm-training-extract`](https://huggingface.co/datasets/sister-software/mailwoman-osm-training-extract).

## License

This model is dual-licensed under **`AGPL-3.0-only OR LicenseRef-Commercial`**. Hugging Face YAML metadata accepts a single primary license identifier (`license: agpl-3.0`); the commercial license option granted by Nirrius LLC (d/b/a Sister Software) applies as stated in [`LICENSE`](./LICENSE).

- Open-source terms: https://github.com/sister-software/mailwoman/blob/main/LICENSE.md
- Commercial terms: https://mailwoman.post/license/terms/commercial-2026-11

Third-party training data attributions and ODbL obligations remain governed by their respective licenses under both branches.

## Citation

```bibtex
@software{mailwoman2026,
  title = {Mailwoman: Neural Address Parser},
  author = {Ellis, Teffen and contributors},
  year = {2026},
  version = {12.2.0},
  url = {https://github.com/sister-software/mailwoman},
  license = {AGPL-3.0-only OR LicenseRef-Commercial}
}
```
