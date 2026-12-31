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

# @mailwoman/neural-weights-en-au

適用於 [Mailwoman](https://mailwoman.post) 的澳洲英語（`en-AU`）純資料權重疊加套件。它啟用澳洲地區路由與國家範圍消歧（例如將 `WA` 解析為 Western Australia 而非 Washington），同時透過 `mailwoman.baseWeights` 共用來自 `@mailwoman/neural-weights-en-us` 的 `model.onnx` 與 `tokenizer.model`。

## 安裝

```sh
npm install mailwoman @mailwoman/neural-weights-en-us @mailwoman/neural-weights-en-au
```

## 用法

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser({ locale: "en-AU" })
const { tree } = await parser.parse("42 St Georges Terrace, Perth WA 6000")
console.log(decodeAsJSON(tree))
```

```sh
mailwoman parse "42 St Georges Terrace, Perth WA 6000" --locale en-AU
```

## 此套件包含的內容

- **共用證據詞典：** `anchor-lexicon-v1.json`、`country-surface-lexicon-v1.json`、`locality-surface-lexicon-v7.json` 與 `street-type-lexicon-v4.json`，與基礎模型預期的通道相符。
- **街道形態學：** `fst-street-morphology.bin`，用於街道類型分析。
- **中繼資料與來源資訊：** `model-card.json`、`PROVENANCE.json` 與 `LICENSE.md`。

## 資料來源與署名

此權重疊加套件透過 `@mailwoman/neural-weights-en-us` 模型圖進行解碼。該模型圖以源自 OpenStreetMap 的地址資料列訓練而成：

> © OpenStreetMap contributors. 資料依 Open Database License (ODbL) 1.0 (https://opendatacommons.org/licenses/odbl/1-0/) 授權；請見 <https://www.openstreetmap.org/copyright>。

此套件中的 `LICENSE.md` 與 `PROVENANCE.json` 重述了基礎模型所需的來源署名，https://mailwoman.post/resources/osm/attribution 則說明 Mailwoman 的 ODbL 合規聲明。

## 授權條款

採用 `AGPL-3.0-only OR LicenseRef-Commercial` 雙重授權。商業授權可免除 AGPL 原始碼公開義務 — 請見 [mailwoman.post/license](https://mailwoman.post/license)。
