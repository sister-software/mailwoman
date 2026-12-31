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
