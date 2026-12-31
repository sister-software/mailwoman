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

# @mailwoman/neural-weights-en-us

[Mailwoman](https://mailwoman.post) 神经网络地址解析器的基础权重包。该纯数据包包含共享的多区域 ONNX 模型、SentencePiece 分词器、美国邮政编码与地名类型对产物，以及适用于美式英语（`en-US`）和拉丁字母区域的证据词典。`@mailwoman/neural` 会在运行时自动加载它。

## 安装

`mailwoman` 默认安装 `@mailwoman/neural-weights-en-us`。将 Mailwoman 添加到项目时，可直接同时安装两者：

```sh
npm install mailwoman @mailwoman/neural-weights-en-us
```

## 用法

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser({ locale: "en-US" })
const { tree } = await parser.parse("1600 Amphitheatre Parkway, Mountain View, CA 94043")
console.log(decodeAsJSON(tree))
```

```sh
mailwoman parse "1600 Amphitheatre Parkway, Mountain View, CA 94043" --locale en-US
```

## 本包包含的内容

- **基础模型与分词器：** `model.onnx`（量化 ONNX 序列标注模型）和 `tokenizer.model`（SentencePiece unigram 词表），由所有拉丁字母区域权重叠加包共享。
- **推理转移与校准：** `crf-transitions.json`、`semi-crf-transitions.json`、`grammar-families.json`、`calibration.json` 和 `calibration-per-locale.json`。
- **美国检索与自动补全产物：** `postcode-us.bin`、`postcode-prefix-us.bin`、`pair-index-us.bin`、`fst-en-us.bin` 和 `fst-street-morphology.bin`。
- **共享证据词典：** `anchor-lexicon-v1.json`、`country-surface-lexicon-v1.json`、`locality-surface-lexicon-v7.json` 和 `street-type-lexicon-v4.json`。
- **元数据与溯源：** `model-card.json`、`PROVENANCE.json` 和 `LICENSE.md`。

## 署名

该模型使用源自 OpenStreetMap 的地址行以及公共政府数据和开放地名录数据源进行训练：

> © OpenStreetMap contributors. Data licensed under the Open Database License (ODbL) 1.0 (https://opendatacommons.org/licenses/odbl/1-0/); see https://www.openstreetmap.org/copyright.

`LICENSE.md` 列出了所有进入训练器的数据源及其必需的署名信息，`PROVENANCE.json` 记录了有效训练数据源及其行数。OpenStreetMap 训练提取数据以 ODbL 1.0 协议单独发布于 https://huggingface.co/datasets/sister-software/mailwoman-osm-training-extract。有关 Mailwoman 的 ODbL 合规声明，请参阅 https://mailwoman.post/resources/osm/attribution。

## 许可证

采用 `AGPL-3.0-only OR LicenseRef-Commercial` 双重许可。商业许可可免除 AGPL 源代码共享义务 —— 请参阅 [mailwoman.post/license](https://mailwoman.post/license)。
