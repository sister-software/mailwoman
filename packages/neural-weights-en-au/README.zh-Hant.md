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
