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

# Mailwoman — 神經地址解析器（CJK：日文、韓文與中文）

Mailwoman 模型家族中的字元路徑成員：包含單一 ONNX 計算圖（`v0.0.3`，`v8-cjk-regs` 第 8,000 步）、封裝固定的 4,451 字元詞彙表，以及適用於日本、韓國、台灣與中國地址的 49 標籤 BIO 分類頭。此模型於 npm 上以 `@mailwoman/neural-weights-cjk` 發佈（與 `mailwoman@12.0.0` 同步），並在 Node.js 中透過 `@mailwoman/neural`（`onnxruntime-node`）執行。若需在瀏覽器中以單一模型同時涵蓋拉丁文、西里爾文、阿拉伯文、印度系文字與 CJK 的推論，請搭配 `WebNeuralWASMRunner` 使用統一全球位元組主幹模型（`sister-software/mailwoman-en-us` `model.mwn1`）。

- **瀏覽器線上示範（僅解析）**：https://huggingface.co/spaces/sister-software/mailwoman
- **完整地理編碼器與地圖**：https://earth.mailwoman.post
- **文件**：https://mailwoman.post/docs
- **原始碼**：https://github.com/sister-software/mailwoman
- **拉丁文與全球配套模型**：[`sister-software/mailwoman-en-us`](https://huggingface.co/sister-software/mailwoman-en-us)
- **授權條款**：`AGPL-3.0-only OR LicenseRef-Commercial`（見 [`LICENSE`](./LICENSE)）

## 使用方式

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

本模型不使用 SentencePiece 分詞器：編碼器為每個 Unicode 碼位產生一個單元，並在 `char-vocab.json` 上加上 ±3 字元的上下文視窗。計算圖輸入為 `char_ids`（`int64`，`batch × sequence × 7`）與 `attention_mask`（`int64`，`batch × sequence`），輸出為 `logits`（`batch × sequence × 49`）。

## 模型詳情

| 欄位       | 值                                                                   |
| ---------- | -------------------------------------------------------------------- |
| 卡片版本   | `0.0.3`（`v8-cjk-regs`，seed 42，第 8,000 步，隨 npm `12.0.0` 發佈） |
| 架構       | Transformer 編碼器（`h=384`，4L，6H，`ffn=1536`），64-d 字元嵌入     |
| 參數量     | 7,551,857                                                            |
| 詞彙表     | 4,451 個字元（`<pad>` 0，`<unk>` 1，依碼位排序）                     |
| 最大單元數 | 96                                                                   |
| 輸出標籤   | 49（1 個 `O` + 24 個 BIO 標籤 × 2），標籤集 `stage3-cjk`             |
| 精度       | fp32（31,201,690 位元組 / 29.8 MiB）                                 |
| 模型 MD5   | `a876d99a1ce90faf1b3be5ab17ada97b`                                   |
| 詞彙表 MD5 | `0fa613bcf93677f129e08f993bdf02c2`                                   |
| ONNX opset | 18                                                                   |

此標籤集在拉丁文 `stage3` 標籤上擴充了日本地址層級（`prefecture`、`municipality`、`district`、`block`、`sub_block`、`building_number`、`building_name`）以及中文組織層級（`locality_unit`）。

## 訓練與評估

模型從零訓練（`v8-cjk-regs`，seed 42，8,000 步，batch 256，bf16，cosine），訓練資料涵蓋：2,000,000 筆由 Overture Maps 地址以五種寫法呈現的日本資料（郵政格式、阿拉伯數字丁目、精簡折疊門牌、限定詞格式以及市區町村假名讀音）；2,000,000 筆來自韓國國家道路名地址名冊（주소DB）的七種寫法資料（官方格式、含建物名稱、無 동、郵遞區號前置、簡稱行政區、無空白及地番格式）；2,000,000 筆來自 Overture Maps 的五種寫法台灣資料（官方格式、無 村里、空白分隔、無 縣市以及含樓層單元格式）；1,666,000 筆來自三個政府名冊（韓國許可名冊、台灣公司登記、日本法人編號）並於訓練前與各名冊對齊的類型化商業地址；以及 126 筆中文組織單位資料。韓國與台灣地址沿用既有 BIO 標籤：시/도 與 縣市 對應 `region`，시군구 與 鄉鎮市區 對應 `subregion`，읍면동/리 與 村里 對應 `dependent_locality`，道路或街道名稱對應 `street`，建物或門牌號碼對應 `house_number`，樓層或子編號對應 `unit`。

| 評估面板                                                                                  |                          結果 |
| ----------------------------------------------------------------------------------------- | ----------------------------: |
| 日本面板（20,000 筆，82 個保留市區町村）：15 km 內原生格式可接受率                        |                        0.9954 |
| 日本各標籤區段完全比對：prefecture / municipality / district / house_number               | 1.000 / 0.997 / 0.989 / 0.990 |
| 韓國面板（20,000 筆，26 個保留 시군구）：region / subregion / dependent_locality 完全比對 |         1.000 / 0.998 / 0.998 |
| 韓國面板：street / house_number / postcode 完全比對                                       |         0.999 / 1.000 / 1.000 |
| 台灣面板（20,000 筆，28 個保留 鄉鎮市區）：region / subregion / street / house_number     | 1.000 / 1.000 / 0.999 / 0.999 |
| 日本法人名冊面板（3,193 筆類型化資料）：district / building_name / house_number           |         0.983 / 0.988 / 0.984 |
| 韓國許可名冊面板（3,522 筆類型化資料）：dependent_locality / house_number / venue         |         0.999 / 0.999 / 0.973 |
| 中文面板（14 筆）：`locality_unit` 區段完全比對                                           |                         13/14 |

中文子集為資料量受限的補強層（總計 126 筆標註資料）。該數值僅作為實測讀數回報，而非一般基準宣稱。評估紀錄存放於儲存庫中的 `docs/records/evals/`。

## 檔案清單

| 檔案              | 用途                                            |
| ----------------- | ----------------------------------------------- |
| `model.onnx`      | `char_ids` 與 `attention_mask` 對應的分類計算圖 |
| `char-vocab.json` | 封裝固定的 4,451 字元詞彙表                     |
| `model-card.json` | 供執行時期讀取的機器可讀模型卡片                |
| `LICENSE`         | 完整雙授權聲明                                  |
| `PROVENANCE.json` | 產物雜湊摘要與已記錄的訓練歸屬資訊              |

## 資料歸屬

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

## 授權條款

本模型以 **`AGPL-3.0-only OR LicenseRef-Commercial`** 雙重授權釋出。Hugging Face 的 YAML 中繼資料僅接受單一主要授權識別碼（`license: agpl-3.0`）；由 Nirrius LLC (d/b/a Sister Software) 授予的商業授權選項依 [`LICENSE`](./LICENSE) 條文適用。

- 開源條款：https://github.com/sister-software/mailwoman/blob/main/LICENSE.md
- 商業條款：https://mailwoman.post/license/terms/commercial-2027-01
