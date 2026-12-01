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

# Mailwoman — Neural Address Parser (v12.0.0)

Mailwoman is a calibrated, retrieval-augmented postal-address parser that runs in Node.js and in browsers via ONNX Runtime Web. Release `v12.0.0` (`v9.0.0-bytestem-v090-s42`, seed 42, step 75,000) replaces the 48,000-entry SentencePiece vocabulary with a multi-scale byte-CNN stem over UTF-8 code-unit windows. It ships on npm as `@mailwoman/neural-weights-en-us@12.0.0` (the base Latin/global weights graph shared across Mailwoman's locale overlays).

- **Live browser demo (parse-only)**: https://huggingface.co/spaces/sister-software/mailwoman-demo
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
| Release version | `12.0.0` (`v9.0.0-bytestem-v090-s42`, seed 42, step 75,000)                                                                                                                                                             |
| Architecture    | Multi-scale byte-CNN stem (window 32, max length 128) + 8-layer RoPE/RelPos encoder (`h=512`, `8H`, `ffn=1536`) + layer-2 10-family SMEAR LoRA+FiLM conditioning                                                        |
| Output heads    | 49-tag unified BIO head, joint linear-chain CRF (`crf-transitions.json`, default Viterbi decoder), semi-Markov span head (`semi-crf-transitions.json`, opt-in), 58-system address-system head, and 6-class outcome head |
| Tokenizer       | None required (`encoder: "byte-stem"` over UTF-8 code-unit windows)                                                                                                                                                     |
| Quantization    | ONNX int8 dynamic, opset 17                                                                                                                                                                                             |
| Int8 size       | 22,982,182 bytes (21.9 MiB)                                                                                                                                                                                             |
| FP32 size       | 90,614,341 bytes (86.4 MiB)                                                                                                                                                                                             |
| Int8 MD5        | `f310a9b4e31d7772b9112b8c6a84fc5c`                                                                                                                                                                                      |
| Int8 SHA-256    | `9a0a31d87754f4a792248fc03b37aef94cd581d174c768215c47fd20be40f21a`                                                                                                                                                      |
| Training corpus | `v0.9.0-compact` (74,923,265 rows), 75,000 steps at batch 512, cosine schedule, trained from scratch                                                                                                                    |
| Provenance      | Run `mwrun_d93dca3a946a4e92ce6f2561`, provenance `mwprov_58a8672e6f481bbdd066c321`, grant `mtg_88553b5da439d4f8dc6c584a`                                                                                                |

## Label set

The model emits 49 BIO labels (`O` plus `B-`/`I-` across 24 components):

`country`, `region`, `locality`, `dependent_locality`, `postcode`, `subregion`, `cedex`, `venue`, `street`, `house_number`, `street_prefix`, `street_suffix`, `unit`, `po_box`, `intersection_a`, `intersection_b`, `prefecture`, `municipality`, `district`, `block`, `sub_block`, `building_number`, `building_name`, `locality_unit`.

## Evaluation

All measurements below compare shipped `12.0.0` (int8) against shipped `11.5.0` (SentencePiece, 6 layers).

### Held-out development set (136,823 rows, 143 countries)

- Equal-country exact parse (96,098 address rows across 143 countries): **91.90%** (vs 89.38% in 11.5.0, +2.52 pp)
- Place-name rows (40,725 rows): **76.40%** (vs 75.73% in 11.5.0)
- Nine-country parse and geocode comparison (28,942 addresses): `12.0.0` outperforms `11.5.0` on both parsing and geocoding in 7 of 9 countries:

| Country                       | Exact parse (11.5.0 → 12.0.0) | Geocode (11.5.0 → 12.0.0) |
| ----------------------------- | ----------------------------: | ------------------------: |
| United States (5,500 / 5,000) |                 94.8% → 95.7% |             83.8% → 85.5% |
| France (5,700 / 4,999)        |                 99.5% → 99.9% |             96.3% → 96.9% |
| United Kingdom (1,200 / 960)  |                 99.2% → 99.3% |             96.8% → 96.9% |
| Germany (5,500 / 4,231)       |                 99.1% → 99.2% |             94.2% → 94.3% |
| India (1,000 / 1,000)         |                 93.0% → 94.3% |             87.8% → 90.5% |
| Australia (3,170 / 1,876)     |                 98.6% → 99.3% |             96.5% → 98.9% |
| New Zealand (1,700 / 882)     |                 95.5% → 96.0% |             96.6% → 98.0% |
| Spain (5,000 / 4,994)         |                 97.3% → 85.6% |             96.0% → 84.5% |
| Italy (5,700 / 5,000)         |                 99.6% → 92.1% |             99.7% → 93.0% |

### Promotion battery (`v9.0.0-base`) and diagnostic checks

- Floors passed: 17 of 18 (max fp32-to-int8 delta: 0.3 pp)
- Perturbed messy-address benchmark (`arena.perturb`, 403 rows): **88.0%** (vs 70.0% in 11.5.0)
- French bare-street intact (`fr.bare_street_intact`): **100.0%**
- Famous places benchmark ([`sister-software/mailwoman-famous-places`](https://huggingface.co/datasets/sister-software/mailwoman-famous-places), 760 queries): **668 / 760** (87.9%)
- French postcode (`fr.postcode`): **98.5%** against 98.8% floor (accepted by operator authorization on 2026-11-30)
- Retired v19 diagnostic (17,832 rows, with 5,000 of 5,000 probe rows verified unseen against `v0.9.0-compact`): exact parse **98.98%** (vs 94.99%), `po_box_cedex` **99.92%** (vs 87.65%), `postal_unit` **100.00%** (vs 80.54%), India **90.98%** (vs 86.23%)

## Known limitations

- **Spanish and Italian Overture bare single-letter units**: `12.0.0` loses 11.7 pp in Spain (606 rows) and 7.6 pp in Italy (384 rows) on Overture Maps rows where a single-letter unit sits between the street name and house number (for example, `CALLE LA CRUZ A, 45, 38589 Arico`).
- **Bare street names and city-region homographs**: short, context-free strings such as `Unter den Linden` or `Zurich, Switzerland` can swap `street`/`locality`/`region` labels.
- **Chinese, Japanese, and Korean addresses**: native CJK scripts route to [`sister-software/mailwoman-cjk`](https://huggingface.co/sister-software/mailwoman-cjk) (`@mailwoman/neural-weights-cjk`).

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

The training corpus `v0.9.0-compact` combines open national address registers, OpenAddresses subsets, BAN (Licence Ouverte 2.0), OS Open Names (OGL-UK-3.0), TIGER/Line (US public domain), Who's On First, Overture Maps, and OpenStreetMap extracts. Full per-source attributions appear in [`LICENSE`](./LICENSE) and [`PROVENANCE.json`](./PROVENANCE.json).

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
  version = {12.0.0},
  url = {https://github.com/sister-software/mailwoman},
  license = {AGPL-3.0-only OR LicenseRef-Commercial}
}
```
