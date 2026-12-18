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

# @mailwoman/neural-weights-en-au

面向 [Mailwoman](https://mailwoman.post) 的澳大利亚英语（`en-AU`）纯数据权重叠加包。它启用澳大利亚区域路由以及国家范围的消歧功能（例如将 `WA` 解析为 Western Australia 而非 Washington），同时通过 `mailwoman.baseWeights` 共享来自 `@mailwoman/neural-weights-en-us` 的 `model.onnx` 和 `tokenizer.model`。

## 安装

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

## 此包含有的内容

- **共享证据词典：** `anchor-lexicon-v1.json`、`country-surface-lexicon-v1.json`、`locality-surface-lexicon-v7.json` 和 `street-type-lexicon-v4.json`，与基础模型所期望的通道相匹配。
- **街道形态学：** `fst-street-morphology.bin`，用于街道类型分析。
- **元数据与来源信息：** `model-card.json`、`PROVENANCE.json` 和 `LICENSE.md`。

## 数据来源与署名

此权重叠加包通过 `@mailwoman/neural-weights-en-us` 模型图进行解码。该模型图使用源自 OpenStreetMap 的地址数据行进行训练：

> © OpenStreetMap contributors. 数据采用 Open Database License (ODbL) 1.0 (https://opendatacommons.org/licenses/odbl/1-0/) 许可；详见 <https://www.openstreetmap.org/copyright>。

此包中的 `LICENSE.md` 和 `PROVENANCE.json` 重复列出了基础模型所需的署名信息，https://mailwoman.post/resources/osm/attribution 说明了 Mailwoman 的 ODbL 合规声明。

## 许可证

采用 `AGPL-3.0-only OR LicenseRef-Commercial` 双重许可。商业许可可豁免 AGPL 源代码共享义务 — 详见 [mailwoman.post/license](https://mailwoman.post/license)。
