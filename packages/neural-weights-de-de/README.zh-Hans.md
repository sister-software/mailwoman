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

# @mailwoman/neural-weights-de-de

面向 [Mailwoman](https://mailwoman.post) 的德语（`de-DE`）纯数据权重叠加包。它借助德国邮编锚点、`Ortsteil` 与 `Gemeinde` 地名类型对以及自动补全数据启用德国地址解析，同时通过 `mailwoman.baseWeights` 共享来自 `@mailwoman/neural-weights-en-us` 的 `model.onnx` 和 `tokenizer.model`。

## 安装

```sh
npm install mailwoman @mailwoman/neural-weights-en-us @mailwoman/neural-weights-de-de
```

## 用法

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser({ locale: "de-DE" })
const { tree } = await parser.parse("Neusser Str. 12, Nippes, 50733 Köln")
console.log(decodeAsJSON(tree))
```

```sh
mailwoman parse "Neusser Str. 12, Nippes, 50733 Köln" --locale de-DE
```

## 此包含有的内容

- **德国邮编锚点：** `postcode-de.bin`，用于五位数字的德国邮政编码。
- **德国地名类型对索引：** `pair-index-de.bin`，提供来自 Who's On First 的 `Ortsteil` 与 `Gemeinde` 配对以消解从属地名歧义。
- **自动补全与街道形态学：** `fst-de-de.bin` 和 `fst-street-morphology.bin`。
- **共享证据词典：** `anchor-lexicon-v1.json`、`country-surface-lexicon-v1.json`、`locality-surface-lexicon-v7.json` 和 `street-type-lexicon-v4.json`。
- **元数据与来源信息：** `model-card.json`、`PROVENANCE.json` 和 `LICENSE.md`。

## 数据来源与署名

此权重叠加包通过 `@mailwoman/neural-weights-en-us` 模型图进行解码。该模型图使用源自 OpenStreetMap 的地址数据行进行训练：

> © OpenStreetMap contributors. 数据采用 Open Database License (ODbL) 1.0 (https://opendatacommons.org/licenses/odbl/1-0/) 许可；详见 <https://www.openstreetmap.org/copyright>。

德国地名类型对索引（`pair-index-de.bin`）使用来自 Who's On First (https://whosonfirst.org/docs/licenses/) 的地名数据。此包中的 `LICENSE.md` 和 `PROVENANCE.json` 列出了完整的数据来源署名，https://mailwoman.post/resources/osm/attribution 说明了 Mailwoman 的 ODbL 合规声明。

## 许可证

采用 `AGPL-3.0-only OR LicenseRef-Commercial` 双重许可。商业许可可豁免 AGPL 源代码共享义务 — 详见 [mailwoman.post/license](https://mailwoman.post/license)。
