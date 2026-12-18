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

# @mailwoman/neural-weights-zh-cn

適用於 [Mailwoman](https://mailwoman.post) 的簡體中文（`zh-CN`）純資料權重疊加套件。它新增中文自動補全資料，同時透過 `mailwoman.baseWeights` 共用 `@mailwoman/neural-weights-cjk` 中的字元級 ONNX 模型（`model.onnx`）與字元詞彙表（`char-vocab.json`，不使用 SentencePiece 分詞器）。

## 安裝

```sh
npm install mailwoman @mailwoman/neural-weights-cjk @mailwoman/neural-weights-zh-cn
```

## 使用方式

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser({ locale: "zh-CN" })
const { tree } = await parser.parse("北京市朝阳区建国门外大街1号")
console.log(decodeAsJSON(tree))
```

```sh
mailwoman parse "北京市朝阳区建国门外大街1号" --locale zh-CN
```

## 本套件包含的內容

- **中文自動補全索引：** `fst-zh-cn.bin`，用於快速查詢中文地名前綴。
- **中繼資料與來源資訊：** `model-card.json`、`PROVENANCE.json` 與 `LICENSE.md`。

## 署名資訊

本權重疊加套件透過 `@mailwoman/neural-weights-cjk` 字元級模型圖進行解碼。完整的資料來源署名請參閱 `LICENSE.md`、`PROVENANCE.json` 與 `@mailwoman/neural-weights-cjk`。

## 授權條款

採用 `AGPL-3.0-only OR LicenseRef-Commercial` 雙重授權。商業授權可豁免 AGPL 原始碼共享義務——請參閱 [mailwoman.post/license](https://mailwoman.post/license)。
