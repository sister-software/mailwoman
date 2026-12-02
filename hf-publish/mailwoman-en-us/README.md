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
  - onnxruntime-web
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

# Mailwoman — Neural Address Parser (v12.1.0)

Mailwoman is a calibrated, retrieval-augmented postal-address parser that runs in Node.js and in browsers via ONNX Runtime Web. Release `v12.1.0` (`v9.2.0-bytestem-global-v092-s42`, seed 42, step 80,000) is the unified global multi-scale byte-CNN stem model trained across Latin, Cyrillic, Arabic, Indic, and all seven CJK corpora (Japan, South Korea, Taiwan, and China), handling CJK addresses directly on `byte-stem` without loading `@mailwoman/neural-weights-cjk`. It ships on npm as `@mailwoman/neural-weights-en-us@12.1.0` (the base global weights graph shared across Mailwoman's locale overlays).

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

### Browser (ONNX Runtime Web, loading directly from Hugging Face)

```js
import { decodeAsJSON } from "@mailwoman/core/decoder"
import { loadNeuralClassifierFromURLs } from "@mailwoman/neural/web/loader"

const base = "https://huggingface.co/sister-software/mailwoman-en-us/resolve/main"
const { classifier, release } = await loadNeuralClassifierFromURLs({
	modelURL: `${base}/model.onnx`,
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

The loader reads `crf-transitions.json`, `semi-crf-transitions.json`, `anchor-lexicon-v1.json`, `country-surface-lexicon-v1.json`, `street-type-lexicon-v3.json`, and `locality-surface-lexicon-v7.json` beside `model.onnx`.

## Model details

| Field           | Value                                                                                                                                                                                                                   |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Release version | `12.1.0` (`v9.2.0-bytestem-global-v092-s42`, seed 42, step 80,000)                                                                                                                                                      |
| Architecture    | Multi-scale byte-CNN stem (window 32, max length 128) + 8-layer RoPE/RelPos encoder (`h=512`, `8H`, `ffn=1536`) + layer-2 10-family SMEAR LoRA+FiLM conditioning                                                        |
| Output heads    | 49-tag unified BIO head, joint linear-chain CRF (`crf-transitions.json`, default Viterbi decoder), semi-Markov span head (`semi-crf-transitions.json`, opt-in), 58-system address-system head, and 6-class outcome head |
| Tokenizer       | None required (`encoder: "byte-stem"` over UTF-8 code-unit windows)                                                                                                                                                     |
| Quantization    | ONNX int8 dynamic, opset 17                                                                                                                                                                                             |
| Int8 size       | 22,982,182 bytes (21.9 MiB)                                                                                                                                                                                             |
| FP32 size       | 90,614,341 bytes (86.4 MiB)                                                                                                                                                                                             |
| Int8 MD5        | `8f7156992e442448cecb89bfdd462106`                                                                                                                                                                                      |
| Int8 SHA-256    | `2356049307dadbf302e4ac21424da652751d6456cd1c3599f4aef6bf6ee743b4`                                                                                                                                                      |
| Training corpus | `v0.9.2-compact` (82,774,490 rows across 201 sources, 192 sources and 247 admitted countries drawn in epoch 0), 80,000 steps at batch 512, cosine schedule, trained from scratch                                        |
| Provenance      | Run `mwrun_9b35c62400d805c9e7a47c9f`, provenance `mwprov_bdbf965ab61ed46bbb7eedf4`, grant `mtg_88553b5da439d4f8dc6c584a`                                                                                                |

## Label set

The model emits 49 BIO labels (`O` plus `B-`/`I-` across 24 components):

`country`, `region`, `locality`, `dependent_locality`, `postcode`, `subregion`, `cedex`, `venue`, `street`, `house_number`, `street_prefix`, `street_suffix`, `unit`, `po_box`, `intersection_a`, `intersection_b`, `prefecture`, `municipality`, `district`, `block`, `sub_block`, `building_number`, `building_name`, `locality_unit`.

## Evaluation

All measurements below evaluate shipped `12.1.0` (int8) against published `12.0.0` (int8 byte-stem).

### Release requirements v21 confirmation set (17,832 verified-unseen rows)

- Lean 4 certificate verified (`outcome: insufficient_evidence`, 14 of 16 checks pass, 0 fail, operator-authorized promotion on 2026-12-02)
- Equal-country exact parse across the nine objective countries (8,632 rows): **98.32%** (vs 98.11% in 12.0.0, +0.21 pp, 95% Bonferroni CI [−0.26, +0.68])
- Geocode outcome (8,632 rows): **95.48%** (vs 95.23% in 12.0.0, +0.25 pp, 95% Bonferroni CI [−0.12, +0.63], `pass`)
- Overall exact parse across all 17,832 confirmation rows: **99.18%** (17,685 / 17,832 vs 98.88% / 17,633 in 12.0.0, 79 fixed and 27 broken)

| Check / Country              | 12.0.0 → 12.1.0 |  Rows |
| ---------------------------- | --------------: | ----: |
| India (`country-IN`)         |   91.0% → 93.0% |   632 |
| Spain (`country-ES`)         |   96.2% → 96.9% | 1,000 |
| United States (`country-US`) |   97.7% → 97.1% | 1,000 |
| Italy (`country-IT`)         |   98.7% → 98.4% | 1,000 |
| France (`country-FR`)        |   99.5% → 99.5% | 1,000 |
| Germany (`country-DE`)       |   99.9% → 99.9% | 1,000 |
| GB / AU / NZ                 | 100.0% → 100.0% | 3,000 |
| PO Box / CEDEX               | 99.05% → 99.95% | 4,000 |
| Venue + Unit                 | 98.86% → 99.26% | 1,494 |
| Country Token                | 99.78% → 99.74% | 2,706 |

### Promotion battery (`v9.0.0-base`) and seven-board CJK parity

- Floors passed: **18 of 18** (`fr.postcode` **99.9%** vs 98.8% floor, `us.micro` **90.3%**, `us.postcode` **98.5%**, `us.locality` **89.6%**, `us.region` **93.8%**, `us.street` **80.4%**)
- Perturbed messy-address benchmark (`arena.perturb`, 403 rows): **88.0%**
- French bare-street intact (`fr.bare_street_intact`): **100.0%**
- Famous places benchmark ([`sister-software/mailwoman-famous-places`](https://huggingface.co/datasets/sister-software/mailwoman-famous-places), 760 queries): **676 / 760** (88.9%)
- Seven-board CJK parity (direct `byte-stem` inference): JP 94.09% (18,818 / 20,000; +1,125 kana gold-exact), JP registry 99.97–100.00% (3,193 rows), KR 89.02% (17,804 / 20,000; +2,196 gold-exact), KR registry 91.65% (3,228 / 3,522), TW 89.45% (17,889 / 20,000; +2,110 gold-exact), TW registry 100.00% across all 6 tags (8,164 rows), CN 13 / 14 `dependent_locality` and `locality_unit`.

## Known limitations

- **Reported v21 confirmation losses against 12.0.0**: `usgov-nad` US moves from 97.70% to 97.10% (1 fixed, 7 broken across 1,000 rows) and `rendered-it` IT moves from 98.70% to 98.40% (1 fixed, 4 broken across 1,000 rows).
- **Bare street names and city-region homographs**: short, context-free strings such as `Unter den Linden` or `Zurich, Switzerland` can swap `street`/`locality`/`region` labels.
- **Chinese, Japanese, and Korean addresses**: `12.1.0` parses native JP, KR, TW, and CN addresses directly on the unified `byte-stem` graph without requiring `@mailwoman/neural-weights-cjk`.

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
| `street-type-lexicon-v3.json`                                    | Street-type evidence lexicon                                                             |
| `locality-surface-lexicon-v7.json`                               | Locality-surface evidence lexicon                                                        |
| `postcode-us.bin`, `postcode-prefix-us.bin`, `pair-index-us.bin` | US retrieval soft-feed binaries                                                          |
| `LICENSE`                                                        | Full dual-license notice and training data attributions                                  |
| `PROVENANCE.json`                                                | Artifact digests, attribution entries, and recorded gaps                                 |

## Training data and ODbL 1.0 offer

The training corpus `v0.9.2-compact` combines open national address registers, OpenAddresses subsets, BAN (Licence Ouverte 2.0), OS Open Names (OGL-UK-3.0), TIGER/Line (US public domain), Who's On First, Overture Maps, Japanese/Korean/Taiwanese public address and business registers (`overture-jp`, `houjin-jp`, `juso-kr`, `localdata-kr`, `overture-tw`, `gcis-tw`), Chinese organizational unit patterns (`coarse-placer-cn-units`), and OpenStreetMap extracts. Full per-source attributions appear in [`LICENSE`](./LICENSE) and [`PROVENANCE.json`](./PROVENANCE.json).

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
  version = {12.1.0},
  url = {https://github.com/sister-software/mailwoman},
  license = {AGPL-3.0-only OR LicenseRef-Commercial}
}
```
