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
