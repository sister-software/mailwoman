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

# @mailwoman/neural-weights-es-es

適用於 [Mailwoman](https://mailwoman.post) 的西班牙語（`es-ES`）純資料權重疊加套件。此套件透過西班牙郵遞區號錨點、地名類型配對與自動補全資料啟用西班牙地址解析，同時透過 `mailwoman.baseWeights` 共享 `@mailwoman/neural-weights-en-us` 中的 `model.onnx` 與 `tokenizer.model`。

## 安裝

```sh
npm install mailwoman @mailwoman/neural-weights-en-us @mailwoman/neural-weights-es-es
```

## 使用方式

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser({ locale: "es-ES" })
const { tree } = await parser.parse("Calle de Alcalá 42, 28014 Madrid")
console.log(decodeAsJSON(tree))
```

```sh
mailwoman parse "Calle de Alcalá 42, 28014 Madrid" --locale es-ES
```

## 套件內容

- **西班牙郵遞區號錨點：** `postcode-es.bin`，用於五位數西班牙郵遞區號。
- **西班牙地名類型配對索引：** `pair-index-es.bin`，用於附屬地名消歧。
- **自動補全與街道構詞：** `fst-es-es.bin` 與 `fst-street-morphology.bin`。
- **共享證據詞典：** `anchor-lexicon-v1.json`、`country-surface-lexicon-v1.json`、`locality-surface-lexicon-v7.json` 與 `street-type-lexicon-v4.json`。
- **中繼資料與來源追溯：** `model-card.json`、`PROVENANCE.json` 與 `LICENSE.md`。

## 來源標示

此權重疊加套件透過 `@mailwoman/neural-weights-en-us` 模型圖進行解碼。該模型圖以源自 OpenStreetMap 的地址資料列訓練而成：

> © OpenStreetMap contributors. Data licensed under the Open Database License (ODbL) 1.0 (https://opendatacommons.org/licenses/odbl/1-0/); see https://www.openstreetmap.org/copyright.

此套件中的 `LICENSE.md` 與 `PROVENANCE.json` 重述基礎模型所需的來源標示，而 https://mailwoman.post/resources/osm/attribution 說明了 Mailwoman 的 ODbL 合規聲明。

## 授權條款

採用 `AGPL-3.0-only OR LicenseRef-Commercial` 雙重授權。商業授權可免除 AGPL 原始碼共享義務 —— 請參閱 [mailwoman.post/license](https://mailwoman.post/license)。
