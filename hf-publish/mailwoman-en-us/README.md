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

# Mailwoman — Neural Address Parser (v14.0.0)

Mailwoman is a calibrated, retrieval-augmented postal-address parser that runs in Node.js via `NativeNeuralRunner` (native AVX-512 VNNI / NEON / AVX2 kernel) and `onnxruntime-node`, and in browsers and Cloudflare Workers via Mailwoman's Rust `wasm32-simd128` kernel (`neural-infer-simd.wasm`, WASM ABI v4). Release `v14.0.0` (`v10.1.0-bytestem-v14-global-v095-s42`, seed 42, step 84,500) is the first v14 global multi-scale byte-CNN stem model trained across Latin, Cyrillic, Arabic, Indic, and all seven CJK corpora (Japan, South Korea, Taiwan, and China) on corpus `v0.9.5-compact` paired with the global `DMSB1` dark-matter sidecar (`v0.9.5-compact-v2.dmsb1`, 64,728,054 unique canonical pairs, 96.74% row coverage). It widens the byte window to `48`, adds decoupled `case_ids` and `boundary_ids` embeddings, upgrades postcode anchors to 36-dim Sphere2Vec (`anchor_features[36]`), adds an 8-channel within-country physical-prior `environment_head` (4-way softmax settlement simplex plus 4 sigmoid quantiles), and removes legacy SentencePiece tokenizer files. It ships on npm as `@mailwoman/neural-weights-en-us@14.0.0` (the base global weights graph shared across Mailwoman's locale overlays).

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
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser()
const { tree } = await parser.parse("350 5th Ave, New York, NY 10118")
console.log(decodeAsJSON(tree))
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

| Field           | Value                                                                                                                                                                                                                                                                                                    |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Release version | `14.0.0` (`v10.1.0-bytestem-v14-global-v095-s42`, seed 42, step 84,500)                                                                                                                                                                                                                                  |
| Architecture    | Multi-scale byte-CNN stem (window 48, max length 128, decoupled `case_ids` and `boundary_ids`) + 8-layer RoPE/RelPos encoder (`h=512`, `8H`, `ffn=1536`) + layer-2 10-family SMEAR LoRA+FiLM conditioning + 36-dim Sphere2Vec postcode anchor channel + 2-dim route-designator channel (`route.rca1`)    |
| Output heads    | 49-tag unified BIO head, joint linear-chain CRF (`crf-transitions.json`, default Viterbi decoder), semi-Markov span head (`semi-crf-transitions.json`, opt-in), 59-system address-system head, CC0 QRank-supervised 6-class outcome head, and 8-channel `environment_head` (4-way simplex + 4 quantiles) |
| Tokenizer       | None required (`encoder: "byte-stem"` over UTF-8 code-unit windows)                                                                                                                                                                                                                                      |
| Quantization    | ONNX int8 dynamic, opset 17                                                                                                                                                                                                                                                                              |
| Int8 size       | 23,023,641 bytes (22.0 MiB)                                                                                                                                                                                                                                                                              |
| FP32 size       | 90,744,997 bytes (86.5 MiB)                                                                                                                                                                                                                                                                              |
| Int8 MD5        | `730fd5ea5b9dd716857afa5b39cdc112`                                                                                                                                                                                                                                                                       |
| Int8 SHA-256    | `3b23ef51c4a2135ef9631260dfd14c800ef2fa216337a2e0af4b6a10a9edfb88`                                                                                                                                                                                                                                       |
| Training corpus | `v0.9.5-compact` (67,449,807 rows across 205 sources, 196 sources and 247 admitted countries drawn in epoch 0) + global `DMSB1` dark-matter sidecar (`v0.9.5-compact-v2.dmsb1`, 64,728,054 canonical pairs, 96.74% row coverage), 84,500 steps at batch 512, cosine schedule, trained from scratch       |
| Provenance      | Run `mwrun_d8105cd1460b0559f242eb1c`, provenance `mwprov_af1f5b58e90a1d3e86a649e5` (parent fp32 `mwprov_3144ef544e8be22d532f5f33`), grant `mtg_88553b5da439d4f8dc6c584a`                                                                                                                                 |

## Label set

The model emits 49 BIO labels (`O` plus `B-`/`I-` across 24 components):

`country`, `region`, `locality`, `dependent_locality`, `postcode`, `subregion`, `cedex`, `venue`, `street`, `house_number`, `street_prefix`, `street_suffix`, `unit`, `po_box`, `intersection_a`, `intersection_b`, `prefecture`, `municipality`, `district`, `block`, `sub_block`, `building_number`, `building_name`, `locality_unit`.

## Evaluation

All measurements below evaluate shipped `14.0.0` (int8) against published `13.1.0` (`v9.5.0` int8 byte-stem).

### Release requirements v26 confirmation set (17,466 verified-unseen rows)

- Lean 4 `mw-verify-verdict` certificate verified (`outcome: pass`, 17 of 17 checks pass, 0 fail, with 50 known-overlap rows excluded)
- Equal-country exact parse across the nine objective countries (8,951 verified-unseen rows): **98.75%** (vs 98.68% in 13.1.0, +0.07 pp, 95% Bonferroni CI [−0.18, +0.33], `pass`)
- Geocode outcome (8,951 verified-unseen rows): **85.00%** (vs 84.94% in 13.1.0, +0.06 pp, 95% Bonferroni CI [−0.17, +0.29], `pass`)
- Overall exact parse across all 17,466 verified-unseen confirmation rows: **99.24%** (vs 99.17% in 13.1.0, +0.07 pp, 22 fixed and 9 broken)

| Check / Country              |   13.1.0 → 14.0.0 |  Rows |
| ---------------------------- | ----------------: | ----: |
| United States (`country-US`) |     95.9% → 95.9% | 1,000 |
| Italy (`country-IT`)         |     98.9% → 98.9% | 1,000 |
| India (`country-IN`, NHP)    |     97.9% → 98.7% |   953 |
| Spain (`country-ES`)         |     96.0% → 95.7% | 1,000 |
| France (`country-FR`)        |     99.5% → 99.5% | 1,000 |
| Germany (`country-DE`)       |   100.0% → 100.0% | 1,000 |
| GB (`country-GB`)            |   100.0% → 100.0% | 1,000 |
| AU / NZ                      |    99.9% → 100.0% | 1,998 |
| PO Box / CEDEX               |   99.75% → 99.88% | 4,000 |
| Venue + Unit                 |   99.10% → 99.22% | 1,784 |
| Country Token                | 100.00% → 100.00% | 1,731 |
| Postal Unit                  |   99.90% → 99.90% |   956 |

### Promotion battery (`v9.0.0-base`) and companion batteries

- Floors passed: **18 of 18** (`fr.postcode` **99.9%** vs 98.8% floor, `us.micro` **90.5%**, `us.postcode` **98.2%**, `us.locality` **91.7%**, `us.region` **93.9%**, `us.street` **81.5%**, `de.native_locality` **90.9%**)
- Perturbed messy-address benchmark (`arena.perturb`, 403 rows): **87.0%**
- French bare-street intact (`fr.bare_street_intact`): **100.0%**
- Famous places benchmark ([`sister-software/mailwoman-famous-places`](https://huggingface.co/datasets/sister-software/mailwoman-famous-places), 760 queries): **742 / 760** (97.63%)
- Paired regression gauntlet (`1,119` counted cases): **1,066 / 1,119** counted (net **+10** over `13.1.0`'s `1,056 / 1,119`; `111` tracked newly-pass, net **+13**)
- SIGSPATIAL 2026 MESSY STREETS Gold Tier (`3,000` scored observations across `959` distinct Web Data Commons addresses, `countryScope: "none"`): `mailwoman-plus-osm` **100.0%** CRR, **99.7%** GH1, **92.7%** GH4, **70.9%** GH6 (`60.7%` ≤ 100 m, `81.8%` ≤ 1 km, median `48 m`, p90 `3.36 km`, `38.1 qps`); `mailwoman-permissive` (zero OSM) **100.0%** CRR, **99.7%** GH1, **91.6%** GH4, **65.9%** GH6 (`55.6%` ≤ 100 m, `77.7%` ≤ 1 km, median `64 m`, p90 `4.34 km`, `37.5 qps`)

## Known limitations

- **Reported v26 confirmation losses against 13.1.0 (all inside registered thresholds)**: `country-ES` exact parse moves from 96.00% to 95.70% (4 fixed / 7 broken across 1,000 rows; `ES` geocode 92.50% to 92.40%) and `IT` geocode moves from 98.90% to 98.50% (0 fixed / 4 broken across 1,000 rows while `IT` exact parse holds at 98.90%).
- **Bare street names and city-region homographs**: short, context-free strings such as `Unter den Linden` or `Zurich, Switzerland` can swap `street`/`locality`/`region` labels.
- **Chinese, Japanese, and Korean addresses**: `14.0.0` parses native JP, KR, TW, and CN addresses directly on the unified `byte-stem` graph without requiring `@mailwoman/neural-weights-cjk`.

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
  version = {14.0.0},
  url = {https://github.com/sister-software/mailwoman},
  license = {AGPL-3.0-only OR LicenseRef-Commercial}
}
```
