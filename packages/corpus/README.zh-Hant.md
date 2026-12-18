<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-active.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/corpus

建構字元對齊的 BIO 序列標註資料集，用於訓練郵政地址解析器。此套件將各國地址轉接器、合成壓力產生器、授權條款原則檢查與全球地址來源登錄表整合於單一管線中。

## 安裝

```sh
npm install @mailwoman/corpus
```

## 快速開始

```ts
import { buildCorpus, RECIPES_BY_NAME, runAdapter } from "@mailwoman/corpus"
import { readAddressSourceRegister } from "@mailwoman/corpus/source-register"
import type { CanonicalRow, LabeledRow } from "@mailwoman/corpus/types"
import { alignRow } from "@mailwoman/corpus/utils"
```

透過 [`mailwoman`](https://www.npmjs.com/package/mailwoman) CLI 執行資料擷取與合成配方：

```sh
mailwoman corpus fetch geonames-postal
mailwoman corpus recipe boundary-stress --count 10000 --out /tmp/boundary-stress.jsonl
```

## 支援的來源家族

| 來源           | 角色                                                       |
| -------------- | ---------------------------------------------------------- |
| 國家地址登錄庫 | 權威政府地址資料集，例如法國 BAN、澳洲 G-NAF 與韓國 Juso。 |
| OpenAddresses  | 涵蓋數十個司法管轄區的開放政府地址點目錄。                 |
| US NAD         | 美國國家地址資料庫（US National Address Database）記錄。   |
| libpostal      | 多語系街道、地點與郵政元件詞典。                           |
| Overture Maps  | 全球地址主題擷取資料。                                     |
| 合成配方       | 產生的邊界壓力、順序變體與大小寫變化訓練列。               |
| OpenStreetMap  | 可選的 ODbL 擷取資料，在無相同方式分享原則下會自動排除。   |

## 核心功能

- **字元位移 BIO 對齊（`alignRow`）：** 直接針對原始地址字串（而非正規化副本）對齊元件範圍，並將對齊失敗的資料列隔離，而非輸出雜訊標籤。
- **來源出處與角色：** 為每筆資料標記 `SourceProvenance`（`source`、`source_id`、`corpus_version`、`license`）與明確的 `AddressRole`（房地產、通訊地址、設施、執業場所或登記營業處）。
- **授權原則強制執行：** 在建置期間評估記錄的 SPDX 授權運算式，使 `--license-policy share-alike-free` 能在資料進入訓練分割前阻擋相同方式分享或不明確的授權。
- **全球地址來源登錄表（`@mailwoman/corpus/source-register`）：** 追蹤 250 個 ISO 司法管轄區與數百個候選地址來源，並提供可稽核的 `ingestEligibilityProblems()` 檢查。
- **公共設施資料匯入：** 為 `mailwoman gazetteer build structures` 提供官方設施與郵局清單。

## 相關套件

- [`@mailwoman/neural`](https://www.npmjs.com/package/@mailwoman/neural) 載入並執行已訓練的地址解析模型。
- [`@mailwoman/gazetteer`](https://www.npmjs.com/package/@mailwoman/gazetteer) 建構行政區劃、郵遞區號與 POI 資料庫。
- [`mailwoman`](https://www.npmjs.com/package/mailwoman) 提供完整的 CLI 與解析函式庫。

## 授權條款

採用 `AGPL-3.0-only OR LicenseRef-Commercial` 雙重授權。商業授權可免除 AGPL 原始碼分享義務 — 請參閱 [mailwoman.post/license](https://mailwoman.post/license)。
