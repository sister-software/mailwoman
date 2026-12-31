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

# @mailwoman/neural-weights-en-gb

面向 [Mailwoman](https://mailwoman.post) 的英国英语（`en-GB`）纯数据权重叠加包。它提供英国邮编锚点、从属地区地名类型配对以及自动补全数据以支持英国地址解析，同时通过 `mailwoman.baseWeights` 共享来自 `@mailwoman/neural-weights-en-us` 的 `model.onnx` 与 `tokenizer.model`。

## 安装

```sh
npm install mailwoman @mailwoman/neural-weights-en-us @mailwoman/neural-weights-en-gb
```

## 使用方法

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser({ locale: "en-GB" })
const { tree } = await parser.parse("10 Downing Street, Westminster, London SW1A 2AA")
console.log(decodeAsJSON(tree))
```

```sh
mailwoman parse "10 Downing Street, Westminster, London SW1A 2AA" --locale en-GB
```

## 本包包含的内容

- **英国邮编锚点：** 用于完整单元邮编和 outward 邮区的 `postcode-gb.bin` 与 `postcode-prefix-gb-esw.bin`。
- **英国地名类型配对索引：** `pair-index-gb.bin`，提供社区、选区（ward）和自治市（borough）的子级到父级配对（例如 `Manchester` 中的 `Didsbury`）。
- **自动补全与街道词法形态：** `fst-en-gb.bin` 与 `fst-street-morphology.bin`。
- **共享证据词典：** `anchor-lexicon-v1.json`、`country-surface-lexicon-v1.json`、`locality-surface-lexicon-v7.json` 与 `street-type-lexicon-v4.json`。
- **元数据与来源记录：** `model-card.json`、`PROVENANCE.json` 与 `LICENSE.md`。

## 署名信息

此权重叠加包通过 `@mailwoman/neural-weights-en-us` 模型图进行解码。该模型图使用源自 OpenStreetMap 的地址行进行训练：

> © OpenStreetMap contributors. Data licensed under the Open Database License (ODbL) 1.0 (https://opendatacommons.org/licenses/odbl/1-0/); see https://www.openstreetmap.org/copyright.

英国地名类型配对索引（`pair-index-gb.bin`）包含来自 Who's On First 的地名配对以及来自 Office for National Statistics Postcode Directory 的伦敦 ward 名称：

> Data from Who's On First. License: https://whosonfirst.org/docs/licenses/. Contains Ordnance Survey data © Crown copyright and database right.
>
> Contains OS data © Crown copyright and database right 2026. Contains Royal Mail data © Royal Mail copyright and database right 2026. Source: Office for National Statistics licensed under the Open Government Licence v.3.0.

本包中的 `LICENSE.md` 和 `PROVENANCE.json` 列出了完整的数据来源署名，https://mailwoman.post/resources/osm/attribution 说明了 Mailwoman 的 ODbL 合规声明。

## 许可证

采用 `AGPL-3.0-only OR LicenseRef-Commercial` 双重许可。商业许可可豁免 AGPL 源代码共享义务 — 详见 [mailwoman.post/license](https://mailwoman.post/license)。
