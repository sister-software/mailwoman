<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-active.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/neural-weights-it-it

适用于 [Mailwoman](https://mailwoman.post) 的意大利语（`it-IT`）纯数据权重叠加包。它提供意大利邮政编码锚点、地名类型对以及自动补全数据以启用意大利地址解析，同时通过 `mailwoman.baseWeights` 共享 `@mailwoman/neural-weights-en-us` 中的 `model.onnx` 和 `tokenizer.model`。

## 安装

```sh
npm install mailwoman @mailwoman/neural-weights-en-us @mailwoman/neural-weights-it-it
```

## 使用方法

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser({ locale: "it-IT" })
const { tree } = await parser.parse("Via del Corso 18, 00186 Roma")
console.log(decodeAsJSON(tree))
```

```sh
mailwoman parse "Via del Corso 18, 00186 Roma" --locale it-IT
```

## 本包包含的内容

- **意大利邮政编码锚点：** `postcode-it.bin`，用于五位数字意大利邮政编码。
- **意大利地名类型对索引：** `pair-index-it.bin`，用于从属地名消歧。
- **自动补全与街道词法形态：** `fst-it-it.bin` 和 `fst-street-morphology.bin`。
- **共享证据词典：** `anchor-lexicon-v1.json`、`country-surface-lexicon-v1.json`、`locality-surface-lexicon-v7.json` 和 `street-type-lexicon-v4.json`。
- **元数据与来源信息：** `model-card.json`、`PROVENANCE.json` 和 `LICENSE.md`。

## 署名信息

本权重叠加包通过 `@mailwoman/neural-weights-en-us` 模型图进行解码。该模型图基于源自 OpenStreetMap 的地址数据行训练而成：

> © OpenStreetMap contributors. Data licensed under the Open Database License (ODbL) 1.0 (https://opendatacommons.org/licenses/odbl/1-0/); see https://www.openstreetmap.org/copyright.

本包中的 `LICENSE.md` 和 `PROVENANCE.json` 重复列出了基础模型所需的署名信息，https://mailwoman.post/resources/osm/attribution 说明了 Mailwoman 的 ODbL 合规声明。

## 许可证

采用 `AGPL-3.0-only OR LicenseRef-Commercial` 双重许可。商业许可可豁免 AGPL 源码共享义务——请参阅 [mailwoman.post/license](https://mailwoman.post/license)。
