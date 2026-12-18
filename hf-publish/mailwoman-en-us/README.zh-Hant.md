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
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-1d40bc?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# Mailwoman — 神經網路地址解析器 (v12.6.0)

Mailwoman 是一個經過校準、檢索增強的郵政地址解析器，在 Node.js 中透過 `onnxruntime-node` 執行，在瀏覽器與 Cloudflare Workers 中透過 Mailwoman 的 Rust `wasm32-simd128` 核心（`neural-infer-simd.wasm`）執行。發行版本 `v12.6.0`（`v9.4.0-bytestem-global-v094-s42`，隨機種子 42，第 80,000 步）是統一的全球多尺度 byte-CNN 主幹模型，於拉丁字母、西里爾字母、阿拉伯字母、印度語系文字以及全部七個 CJK 語料庫（日本、韓國、台灣與中國）上訓練。它在 `v0.9.3-compact` 的基礎上擴充了重建的南亞名冊擷取資料（`rendered-pk-register` 與 `rendered-bd-register`）、新增的 `rendered-vn-register` 以及涵蓋 35 個國家的 `fragment-street-locality`，同時保留 2 維道路編號通道（`route.rca1`）、CC0 QRank 軟目標結果監督、`street-type-lexicon-v4.json` 以及 `de-de`、`es-es` 與 `it-it` 的郵遞區號錨點二進位檔。此模型於 npm 上以 `@mailwoman/neural-weights-en-us@12.6.0` 發布（Mailwoman 各區域疊加套件共用的基礎全球權重圖）。

- **線上瀏覽器示範（僅解析）**：https://huggingface.co/spaces/sister-software/mailwoman
- **完整地理編碼器與地圖**：https://earth.mailwoman.post
- **文件**：https://mailwoman.post/docs
- **原始碼**：https://github.com/sister-software/mailwoman
- **npm 套件**：[`mailwoman`](https://www.npmjs.com/package/mailwoman)、[`@mailwoman/neural-weights-en-us`](https://www.npmjs.com/package/@mailwoman/neural-weights-en-us)
- **授權條款**：`AGPL-3.0-only OR LicenseRef-Commercial`（請參閱[授權條款](#授權條款)章節與 [`LICENSE`](./LICENSE)）

## 用法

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

### 瀏覽器（Rust `wasm32-simd128` 核心，直接從 Hugging Face 載入）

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

載入器會在 `model.onnx` 旁一併讀取 `crf-transitions.json`、`semi-crf-transitions.json`、`anchor-lexicon-v1.json`、`country-surface-lexicon-v1.json`、`street-type-lexicon-v4.json` 與 `locality-surface-lexicon-v7.json`。

## 模型詳細資訊

| 欄位         | 值                                                                                                                                                                                              |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 發行版本     | `12.6.0` (`v9.4.0-bytestem-global-v094-s42`, seed 42, step 80,000)                                                                                                                              |
| 架構         | 多尺度 byte-CNN 主幹（視窗 32，最大長度 128）+ 8 層 RoPE/RelPos 編碼器（`h=512`，`8H`，`ffn=1536`）+ 第 2 層 10 族 SMEAR LoRA+FiLM 條件調變 + 2 維道路編號通道（`route.rca1`）                  |
| 輸出頭       | 49 標籤統一 BIO 頭、聯合線性鏈 CRF（`crf-transitions.json`，預設 Viterbi 解碼器）、半馬可夫區段頭（`semi-crf-transitions.json`，選用啟用）、58 體系地址系統頭，以及 CC0 QRank 監督的 6 類結果頭 |
| 分詞器       | 不需要分詞器（於 UTF-8 碼元視窗上使用 `encoder: "byte-stem"`）                                                                                                                                  |
| 量化方式     | ONNX int8 動態量化，opset 17                                                                                                                                                                    |
| Int8 大小    | 22,989,408 位元組 (21.9 MiB)                                                                                                                                                                    |
| FP32 大小    | 90,623,521 位元組 (86.4 MiB)                                                                                                                                                                    |
| Int8 MD5     | `6ee0bf2f1be5ced46854522a35051d41`                                                                                                                                                              |
| Int8 SHA-256 | `fa1ed5327e8ebee8a9c2eacc171dd259570cd9d88b8baeabd09ce26bf4d9e54e`                                                                                                                              |
| 訓練語料     | `v0.9.4-compact`（來自 203 個資料來源的 66,612,660 列，第 0 輪抽取 194 個資料來源與 247 個准入國家），批次大小 512 訓練 80,000 步，餘弦排程，從頭訓練                                           |
| 溯源資訊     | 執行 `mwrun_88596073f409adcce86edc52`，溯源 `mwprov_f8578f98f7556153f456a6ee`（父層 fp32 `mwprov_570fabbfa37f2bfec8148f63`），授權 `mtg_88553b5da439d4f8dc6c584a`                               |

## 標籤集

模型輸出 49 個 BIO 標籤（`O` 以及涵蓋 24 個元件的 `B-`/`I-`）：

`country`, `region`, `locality`, `dependent_locality`, `postcode`, `subregion`, `cedex`, `venue`, `street`, `house_number`, `street_prefix`, `street_suffix`, `unit`, `po_box`, `intersection_a`, `intersection_b`, `prefecture`, `municipality`, `district`, `block`, `sub_block`, `building_number`, `building_name`, `locality_unit`.

## 評測

以下所有量測皆以發行的 `12.6.0`（int8）對照已發布的 `12.2.0`（int8 byte-stem）。

### 發行需求 v24 確認集（20,464 筆經核驗未見資料列）

- Lean 4 `mw-verify-verdict` 憑證已驗證（`outcome: pass`，17 項檢查全數通過，0 項失敗，已排除 10 筆已知重疊列）
- 九個目標國家等權精確解析率（8,623 筆經核驗未見資料列）：**98.07%**（對比 12.2.0 的 98.07%，−0.00 pp，95% Bonferroni 信賴區間 [−0.39, +0.39]，`pass`）
- 地理編碼結果（8,623 筆經核驗未見資料列）：**85.95%**（對比 12.2.0 的 86.06%，−0.11 pp，95% Bonferroni 信賴區間 [−0.42, +0.19]，`pass`）
- 全部 20,464 筆經核驗未見確認列的整體精確解析率：**99.19%**（20,299 / 20,464 對比 12.2.0 的 99.22% / 20,304，修復 19 筆、退步 24 筆）

| 檢查項目 / 國家       | 12.2.0 → 12.6.0 |  列數 |
| --------------------- | --------------: | ----: |
| 美國 (`country-US`)   |   96.5% → 96.5% | 1,000 |
| 義大利 (`country-IT`) |   98.5% → 98.6% | 1,000 |
| 印度 (`country-IN`)   |   92.4% → 93.2% |   632 |
| 西班牙 (`country-ES`) |   95.6% → 94.7% | 1,000 |
| 法國 (`country-FR`)   |   99.9% → 99.9% | 1,000 |
| 德國 (`country-DE`)   |   99.9% → 99.9% | 1,000 |
| GB / AU               | 100.0% → 100.0% | 2,000 |
| 紐西蘭 (`country-NZ`) |   99.8% → 99.8% |   991 |
| PO Box / CEDEX        | 99.90% → 99.90% | 4,000 |
| Venue + Unit          | 99.60% → 99.49% | 1,762 |
| Country Token         | 99.96% → 99.94% | 5,079 |
| Postal Unit           | 99.90% → 100.0% |   956 |

### 晉升測試組 (`v9.0.0-base`) 與配套測試組

- 通過的下限指標：**18 / 18**（`fr.postcode` **99.9%** 對比 98.8% 下限，`us.micro` **90.0%**，`us.postcode` **98.1%**，`us.locality` **91.0%**，`us.region` **93.4%**，`us.street` **79.4%**）
- 擾動雜亂地址基準（`arena.perturb`，403 列）：**88.0%**
- 法語純街道名完好率（`fr.bare_street_intact`）：**100.0%**
- 著名地點基準（[`sister-software/mailwoman-famous-places`](https://huggingface.co/datasets/sister-software/mailwoman-famous-places)，760 筆查詢）：**743 / 760**（97.76%，於 `Eldgjá` 與 `Астана` 新增 +2 修復，0 退步）
- 配對回歸測試集（`1,341` 筆案例）：**1,117 / 1,341**（計分 `1,023 / 1,085` 與追蹤 `94`，較 `12.2.0` 的 `1,111 / 1,341` 淨增 **+6**）
- 配對 Option 2 目標面板（`PK`、`VN`、`BD`、`S8_street_no_hn`，`n = 1,958`）：`<= 100 m` **53.06% → 55.06%**（`+70 / −31`），`<= 1 km` **74.16% → 77.17%**（`+98 / −39`；`PK` Tier A1 `+5.50 pp`，`S8_street_no_hn` `+4.29 pp`），`<= 5 km` **82.38% → 84.32%**

## 已知限制

- **相較 12.2.0 已回報的 v24 確認集下降項（皆於登錄門檻內）**：`country-ES` 精確解析自 95.60% 降至 94.70%（主要由 `es-navarra` 自 96.88% 降至 94.06% 所致，9 筆退步、0 筆修復；`ES` 地理編碼自 92.60% 升至 92.70%），無提示 `IN` 地理編碼自 80.54% 降至 79.11%（632 列上 −1.42 pp，而有提示 `IN` 精確解析自 92.41% 升至 93.20%），`venue_unit` 自 99.60% 降至 99.49%（1,762 列中修復 3 筆 / 退步 5 筆），`country_token` 自 99.96% 降至 99.94%（5,079 列中修復 0 筆 / 退步 1 筆）。
- **孤立街道名與城市-區域同形詞**：例如 `Unter den Linden` 或 `Zurich, Switzerland` 等缺乏上下文的短字串可能會互換 `street`/`locality`/`region` 標籤。
- **中文、日文與韓文地址**：`12.6.0` 可於統一的 `byte-stem` 運算圖上直接解析原生 JP、KR、TW 與 CN 地址，不需 `@mailwoman/neural-weights-cjk`。

## 檔案

| 檔案                                                             | 用途                                                                               |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `model.onnx`                                                     | Int8 動態量化 byte-stem ONNX 分類器                                                |
| `model-card.json`                                                | 機器可讀模型卡（`labels`、`requires`、`address_systems`、`outcomes`、`files_md5`） |
| `crf-transitions.json`                                           | 用於 Viterbi 解碼的線性鏈 CRF 轉移矩陣                                             |
| `semi-crf-transitions.json`                                      | 用於選用區段解碼的半馬可夫 CRF 轉移矩陣                                            |
| `grammar-families.json`                                          | 用於 SMEAR LoRA+FiLM 條件調變的語法族表                                            |
| `anchor-lexicon-v1.json`                                         | 地名錄錨點軟輸入詞典                                                               |
| `country-surface-lexicon-v1.json`                                | 國家表層形式軟輸入詞典                                                             |
| `street-type-lexicon-v4.json`                                    | 道路類型證據詞典                                                                   |
| `locality-surface-lexicon-v7.json`                               | 地區表層形式證據詞典                                                               |
| `postcode-us.bin`, `postcode-prefix-us.bin`, `pair-index-us.bin` | 美國檢索軟輸入二進位檔                                                             |
| `LICENSE`                                                        | 完整雙重授權聲明與訓練資料署名                                                     |
| `PROVENANCE.json`                                                | 產物摘要、署名項目與已記錄之缺口                                                   |

## 訓練資料與 ODbL 1.0 要約

訓練語料 `v0.9.4-compact` 結合了開放國家地址名冊、OpenAddresses 子集、BAN (Licence Ouverte 2.0)、OS Open Names (OGL-UK-3.0)、TIGER/Line（美國公眾領域）、Who's On First、Overture Maps、日本/韓國/台灣公開地址與企業名冊（`overture-jp`、`houjin-jp`、`juso-kr`、`localdata-kr`、`overture-tw`、`gcis-tw`）、中國組織單位樣式（`coarse-placer-cn-units`）、重建的南亞與東南亞名冊擷取資料（`rendered-pk-register`、`rendered-bd-register`、`rendered-vn-register`）、涵蓋 35 個國家的 `fragment-street-locality` 以及 OpenStreetMap 擷取資料。完整的逐一來源署名載於 [`LICENSE`](./LICENSE) 與 [`PROVENANCE.json`](./PROVENANCE.json)。

- **OpenStreetMap 署名**：© OpenStreetMap contributors，依 [Open Database License (ODbL) 1.0](https://opendatacommons.org/licenses/odbl/1-0/) 授權。
- **ODbL 1.0 section 4.6(a) 要約**：衍生自 OpenStreetMap 的訓練擷取資料以機器可讀 Parquet 格式發布於 [`sister-software/mailwoman-osm-training-extract`](https://huggingface.co/datasets/sister-software/mailwoman-osm-training-extract)。

## 授權條款

本模型採 **`AGPL-3.0-only OR LicenseRef-Commercial`** 雙重授權。Hugging Face YAML 中繼資料僅接受單一主要授權識別碼（`license: agpl-3.0`）；由 Nirrius LLC (d/b/a Sister Software) 授予的商業授權選項依 [`LICENSE`](./LICENSE) 所述適用。

- 開源條款：https://github.com/sister-software/mailwoman/blob/main/LICENSE.md
- 商業條款：https://mailwoman.post/license/terms/commercial-2027-01

在兩種授權分支下，第三方訓練資料署名與 ODbL 義務仍受各自授權條款規範。

## 引用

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
