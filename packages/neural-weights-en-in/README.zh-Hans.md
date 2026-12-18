<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-1d40bc?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/neural-weights-en-in

面向 [Mailwoman](https://mailwoman.post) 的印度英语（`en-IN`）纯数据权重叠加包。它提供区域到城市的地名类型配对（包括 `Bangalore` 与 `Bengaluru` 等历史及更名后的英文城市写法）以支持印度地址解析，同时通过 `mailwoman.baseWeights` 共享来自 `@mailwoman/neural-weights-en-us` 的 `model.onnx` 与 `tokenizer.model`。

## 安装

```sh
npm install mailwoman @mailwoman/neural-weights-en-us @mailwoman/neural-weights-en-in
```

## 使用方法

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser({ locale: "en-IN" })
const { tree } = await parser.parse("12 MG Road, Indiranagar, Bengaluru, Karnataka 560038")
console.log(decodeAsJSON(tree))
```

```sh
mailwoman parse "12 MG Road, Indiranagar, Bengaluru, Karnataka 560038" --locale en-IN
```

## 本包包含的内容

- **印度地名类型配对索引：** `pair-index-in.bin`，索引来自 Who's On First 的有效区域到城市配对及英文城市更名变体，使子区域能与所属城市分开解析。
- **街道词法形态：** 用于街道类型分析的 `fst-street-morphology.bin`。
- **共享证据词典：** `anchor-lexicon-v1.json`、`country-surface-lexicon-v1.json`、`locality-surface-lexicon-v7.json` 与 `street-type-lexicon-v4.json`。
- **元数据与来源记录：** `model-card.json`、`PROVENANCE.json` 与 `LICENSE.md`。

## 署名信息

此权重叠加包通过 `@mailwoman/neural-weights-en-us` 模型图进行解码。该模型图使用源自 OpenStreetMap 的地址行进行训练：

> © OpenStreetMap contributors. Data licensed under the Open Database License (ODbL) 1.0 (https://opendatacommons.org/licenses/odbl/1-0/); see https://www.openstreetmap.org/copyright.

印度地名类型配对索引（`pair-index-in.bin`）使用来自 Who's On First 的地名数据 (https://whosonfirst.org/docs/licenses/)。本包中的 `LICENSE.md` 和 `PROVENANCE.json` 列出了完整的数据来源署名，https://mailwoman.post/resources/osm/attribution 说明了 Mailwoman 的 ODbL 合规声明。

## 许可证

采用 `AGPL-3.0-only OR LicenseRef-Commercial` 双重许可。商业许可可豁免 AGPL 源代码共享义务 — 详见 [mailwoman.post/license](https://mailwoman.post/license)。
