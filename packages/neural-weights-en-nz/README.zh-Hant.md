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

# @mailwoman/neural-weights-en-nz

適用於 [Mailwoman](https://mailwoman.post) 的紐西蘭英語（`en-NZ`）純資料權重疊加套件。它提供郊區到城鎮的地名類型配對（包含 `Mangawhai, Mangawhai` 等郊區與城鎮同名的情況）以支援紐西蘭地址解析，同時透過 `mailwoman.baseWeights` 共用來自 `@mailwoman/neural-weights-en-us` 的 `model.onnx` 與 `tokenizer.model`。

## 安裝

```sh
npm install mailwoman @mailwoman/neural-weights-en-us @mailwoman/neural-weights-en-nz
```

## 使用方式

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser({ locale: "en-NZ" })
const { tree } = await parser.parse("12 Steyne Avenue, Plimmerton, Porirua 5026")
console.log(decodeAsJSON(tree))
```

```sh
mailwoman parse "12 Steyne Avenue, Plimmerton, Porirua 5026" --locale en-NZ
```

## 本套件包含的內容

- **紐西蘭地名類型配對索引：** `pair-index-nz.bin`，提供用於附屬地區消歧的郊區到城鎮配對。
- **街道詞法形態：** 用於街道類型分析的 `fst-street-morphology.bin`。
- **共用證據詞典：** `anchor-lexicon-v1.json`、`country-surface-lexicon-v1.json`、`locality-surface-lexicon-v7.json` 與 `street-type-lexicon-v4.json`。
- **中繼資料與來源紀錄：** `model-card.json`、`PROVENANCE.json` 與 `LICENSE.md`。

## 來源標示

此權重疊加套件透過 `@mailwoman/neural-weights-en-us` 模型圖進行解碼。該模型圖使用源自 OpenStreetMap 的地址資料列訓練而成：

> © OpenStreetMap contributors. Data licensed under the Open Database License (ODbL) 1.0 (https://opendatacommons.org/licenses/odbl/1-0/); see https://www.openstreetmap.org/copyright.

紐西蘭地名類型配對索引（`pair-index-nz.bin`）基於源自 LINZ 的 OpenAddresses New Zealand 資料建構。本套件中的 `LICENSE.md` 與 `PROVENANCE.json` 列出了完整的資料來源標示，https://mailwoman.post/resources/osm/attribution 則說明了 Mailwoman 的 ODbL 合規聲明。

## 授權條款

採用 `AGPL-3.0-only OR LicenseRef-Commercial` 雙重授權。商業授權可豁免 AGPL 原始碼分享義務 — 詳見 [mailwoman.post/license](https://mailwoman.post/license)。
