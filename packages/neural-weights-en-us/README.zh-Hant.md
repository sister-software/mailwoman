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

# @mailwoman/neural-weights-en-us

[Mailwoman](https://mailwoman.post) 神經網路地址解析器的基礎權重套件。此純資料套件包含共享的多地區 ONNX 模型、SentencePiece 分詞器、美國郵遞區號與地名類型配對成品，以及適用於美式英語（`en-US`）與拉丁字母地區的證據詞典。`@mailwoman/neural` 會在執行階段自動載入此套件。

## 安裝

`mailwoman` 預設會安裝 `@mailwoman/neural-weights-en-us`。將 Mailwoman 加入專案時，可直接同時安裝兩者：

```sh
npm install mailwoman @mailwoman/neural-weights-en-us
```

## 使用方式

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser({ locale: "en-US" })
const { tree } = await parser.parse("1600 Amphitheatre Parkway, Mountain View, CA 94043")
console.log(decodeAsJSON(tree))
```

```sh
mailwoman parse "1600 Amphitheatre Parkway, Mountain View, CA 94043" --locale en-US
```

## 套件內容

- **基礎模型與分詞器：** `model.onnx`（量化 ONNX 序列標註模型）與 `tokenizer.model`（SentencePiece unigram 詞彙表），由所有拉丁字母地區權重疊加套件共享。
- **推論轉移與校準：** `crf-transitions.json`、`semi-crf-transitions.json`、`grammar-families.json`、`calibration.json` 與 `calibration-per-locale.json`。
- **美國檢索與自動補全成品：** `postcode-us.bin`、`postcode-prefix-us.bin`、`pair-index-us.bin`、`fst-en-us.bin` 與 `fst-street-morphology.bin`。
- **共享證據詞典：** `anchor-lexicon-v1.json`、`country-surface-lexicon-v1.json`、`locality-surface-lexicon-v7.json` 與 `street-type-lexicon-v4.json`。
- **中繼資料與來源追溯：** `model-card.json`、`PROVENANCE.json` 與 `LICENSE.md`。

## 來源標示

此模型以源自 OpenStreetMap 的地址資料列，連同公開政府資料與開放地名錄來源進行訓練：

> © OpenStreetMap contributors. Data licensed under the Open Database License (ODbL) 1.0 (https://opendatacommons.org/licenses/odbl/1-0/); see https://www.openstreetmap.org/copyright.

`LICENSE.md` 列出所有進入訓練器的資料來源及其必要的標示方式，`PROVENANCE.json` 則記錄實際使用的訓練來源與其資料列數。OpenStreetMap 訓練擷取資料另依 ODbL 1.0 授權發布於 https://huggingface.co/datasets/sister-software/mailwoman-osm-training-extract。Mailwoman 的 ODbL 合規聲明請參閱 https://mailwoman.post/resources/osm/attribution。

## 授權條款

採用 `AGPL-3.0-only OR LicenseRef-Commercial` 雙重授權。商業授權可免除 AGPL 原始碼共享義務 —— 請參閱 [mailwoman.post/license](https://mailwoman.post/license)。
