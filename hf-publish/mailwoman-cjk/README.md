---
license: agpl-3.0
language:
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
  - mailwoman
  - japanese
  - korean
  - chinese
  - geocoding
metrics:
  - accuracy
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

# Mailwoman — Neural Address Parser (CJK: Japanese, Korean, and Chinese)

The character-path member of the Mailwoman model family: one ONNX graph (`v0.0.3`, `v8-cjk-regs` step 8,000), one sealed 4,451-character vocabulary, and one 49-label BIO head for Japanese, Korean, Taiwanese, and Chinese addresses. It ships on npm as `@mailwoman/neural-weights-cjk` (in sync with `mailwoman@12.0.0`) and runs in Node.js under `@mailwoman/neural` (`onnxruntime-node`). For browser inference covering Latin, Cyrillic, Arabic, Indic, and CJK in one model, use the unified global byte-stem model (`sister-software/mailwoman-en-us` `model.mwn1`) with `WebNeuralWASMRunner`.

- **Live browser demo (parse-only)**: https://huggingface.co/spaces/sister-software/mailwoman
- **Full geocoder and map**: https://earth.mailwoman.post
- **Documentation**: https://mailwoman.post/docs
- **Source code**: https://github.com/sister-software/mailwoman
- **Latin and global companion model**: [`sister-software/mailwoman-en-us`](https://huggingface.co/sister-software/mailwoman-en-us)
- **License**: `AGPL-3.0-only OR LicenseRef-Commercial` (see [`LICENSE`](./LICENSE))

## Usage

### Node.js

```sh
npm install mailwoman @mailwoman/neural-weights-cjk
```

```js
import { NeuralAddressClassifier } from "@mailwoman/neural"

const classifier = await NeuralAddressClassifier.loadFromWeights({ locale: "ja-JP" })
await classifier.parseJSON("東京都千代田区丸の内1丁目9-1")
// { prefecture: "東京都", municipality: "千代田区", district: "丸の内", block: "1丁目", house_number: "9-1" }
```

There's no SentencePiece tokenizer: the encoder emits one unit per Unicode code point with a ±3 character context window over `char-vocab.json`. The graph inputs are `char_ids` (`int64`, `batch × sequence × 7`) and `attention_mask` (`int64`, `batch × sequence`), and the output is `logits` (`batch × sequence × 49`).

## Model details

| Field         | Value                                                                       |
| ------------- | --------------------------------------------------------------------------- |
| Card version  | `0.0.3` (`v8-cjk-regs`, seed 42, step 8,000, shipped in npm `12.0.0`)       |
| Architecture  | Transformer encoder (`h=384`, 4L, 6H, `ffn=1536`), 64-d character embedding |
| Parameters    | 7,551,857                                                                   |
| Vocabulary    | 4,451 characters (`<pad>` 0, `<unk>` 1, code-point order)                   |
| Max units     | 96                                                                          |
| Output labels | 49 (1 `O` + 24 BIO tags × 2), label set `stage3-cjk`                        |
| Precision     | fp32 (31,201,690 bytes / 29.8 MiB)                                          |
| Model MD5     | `a876d99a1ce90faf1b3be5ab17ada97b`                                          |
| Vocab MD5     | `0fa613bcf93677f129e08f993bdf02c2`                                          |
| ONNX opset    | 18                                                                          |

The label set extends the Latin `stage3` tags with Japanese tiers (`prefecture`, `municipality`, `district`, `block`, `sub_block`, `building_number`, `building_name`) and the Chinese organizational ladder (`locality_unit`).

## Train and evaluate

Trained from scratch (`v8-cjk-regs`, seed 42, 8,000 steps, batch 256, bf16, cosine) on 2,000,000 Japanese rows rendered from Overture Maps addresses in five registers (postal form, Arabic chōme, compact folded number, designator form, and municipality kana reading), 2,000,000 Korean rows from the national road-name address register (주소DB) in seven registers (official, with building name, without 동, postcode-first, short region, unspaced, and lot-number form), 2,000,000 Taiwanese rows from Overture Maps addresses in five registers (official, without 村里, spaced, without 縣市, with floor unit), 1,666,000 typed business addresses from three government registries (Korean permits, Taiwanese companies, Japanese corporate numbers) aligned against each register before training, and 126 Chinese organizational-unit rows. Korean and Taiwanese addresses reuse the existing BIO tags: 시/도 and 縣市 map to `region`, 시군구 and 鄉鎮市區 to `subregion`, 읍면동/리 and 村里 to `dependent_locality`, road or street names to `street`, building or house numbers to `house_number`, and floors or sub-numbers to `unit`.

| Evaluation board                                                                                 |                        Result |
| ------------------------------------------------------------------------------------------------ | ----------------------------: |
| Japanese board (20,000 rows, 82 held-out municipalities): native-register acceptability at 15 km |                        0.9954 |
| Japanese per-tag span exact match: prefecture / municipality / district / house_number           | 1.000 / 0.997 / 0.989 / 0.990 |
| Korean board (20,000 rows, 26 held-out 시군구): region / subregion / dependent_locality exact    |         1.000 / 0.998 / 0.998 |
| Korean board: street / house_number / postcode exact                                             |         0.999 / 1.000 / 1.000 |
| Taiwanese board (20,000 rows, 28 held-out 鄉鎮市區): region / subregion / street / house_number  | 1.000 / 1.000 / 0.999 / 0.999 |
| Japanese corporate-register board (3,193 typed rows): district / building_name / house_number    |         0.983 / 0.988 / 0.984 |
| Korean permit-register board (3,522 typed rows): dependent_locality / house_number / venue       |         0.999 / 0.999 / 0.973 |
| Chinese board (14 rows): `locality_unit` span exact match                                        |                         13/14 |

The Chinese subset is a supply-limited overlay (126 labeled rows in total). That figure is reported as an observed read rather than a general benchmark claim. Evaluation receipts live in the repository under `docs/records/evals/`.

## Files

| File              | Purpose                                                 |
| ----------------- | ------------------------------------------------------- |
| `model.onnx`      | Classifier graph behind `char_ids` and `attention_mask` |
| `char-vocab.json` | Sealed 4,451-character vocabulary                       |
| `model-card.json` | Machine-readable card the runtime reads                 |
| `LICENSE`         | Full dual-license notice                                |
| `PROVENANCE.json` | Artifact digests and recorded training attribution      |

## Attribution

Japanese address data © Overture Maps Foundation contributors (Addresses theme, under upstream register terms); administrative names from Who's On First. Japanese corporate-number register from 国税庁 法人番号公表サイト (National Tax Agency, Corporate Number Publication Site); the three published fields are free for anyone to use under the site's 利用規約.

Korean road-name address data (주소DB) from 행정안전부 (Ministry of the Interior and Safety), 도로명주소 (juso.go.kr), under 공공누리 제1유형 (KOGL Type 1). That license requires attribution and permits commercial use, derivatives, and redistribution. Korean permit registry from 행정안전부, 지방행정인허가데이터 (localdata.go.kr), 이용허락범위 제한 없음.

Taiwanese address data © Overture Maps Foundation contributors (Addresses theme, Overture release 2026-06-17.0), from OpenAddresses under the 政府資料開放授權條款－第1版 (Open Government Data License, Taiwan, v1.0). That license requires this attribution:

- New Taipei City Government Civil Affairs Bureau
- Taichung City Government Civil Affairs Bureau
- Kaohsiung City Government Civil Affairs Bureau
- Taipei City Government Civil Affairs Bureau
- Taoyuan City Government Civil Affairs Bureau
- Tainan City Government Civil Affairs Bureau
- Changhua County Government Civil Affairs Office
- Pingtung County Government
- Yunlin County Government
- Hsinchu County Civil Affairs Office
- Miaoli Civil Affairs Office
- Hsinchu City Civil Affairs Office
- Keelung City Government Civil Affairs Bureau
- Penghu County Government
- Kinmen County Civil Affairs Office

Taiwanese company register from 經濟部商業發展署 (Ministry of Economic Affairs, Administration for Commerce Development) under the same license.

## License

This model is dual-licensed under **`AGPL-3.0-only OR LicenseRef-Commercial`**. Hugging Face YAML metadata accepts a single primary license identifier (`license: agpl-3.0`); the commercial license option granted by Nirrius LLC (d/b/a Sister Software) applies as stated in [`LICENSE`](./LICENSE).

- Open-source terms: https://github.com/sister-software/mailwoman/blob/main/LICENSE.md
- Commercial terms: https://mailwoman.post/license/terms/commercial-2027-01
