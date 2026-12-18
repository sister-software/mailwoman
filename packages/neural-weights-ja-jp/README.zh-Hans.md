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

# @mailwoman/neural-weights-ja-jp

适用于 [Mailwoman](https://mailwoman.post) 的日语（`ja-JP`）纯数据权重叠加包。它添加日语自动补全数据，同时通过 `mailwoman.baseWeights` 共享 `@mailwoman/neural-weights-cjk` 中的字符级 ONNX 模型（`model.onnx`）和字符词表（`char-vocab.json`，不使用 SentencePiece 分词器）。

## 安装

```sh
npm install mailwoman @mailwoman/neural-weights-cjk @mailwoman/neural-weights-ja-jp
```

## 使用方法

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser({ locale: "ja-JP" })
const { tree } = await parser.parse("東京都千代田区丸の内1丁目9-1")
console.log(decodeAsJSON(tree))
```

```sh
mailwoman parse "東京都千代田区丸の内1丁目9-1" --locale ja-JP
```

## 本包包含的内容

- **日语自动补全索引：** `fst-ja-jp.bin`，用于快速查找日本地名前缀。
- **元数据与来源信息：** `model-card.json`、`PROVENANCE.json` 和 `LICENSE.md`。

## 署名信息

本权重叠加包通过 `@mailwoman/neural-weights-cjk` 字符级模型图进行解码。其日语训练数据致谢 Overture Maps Foundation 贡献者 (https://docs.overturemaps.org/attribution/)、Who's On First (https://whosonfirst.org/docs/licenses/) 以及日本国税厅法人编号公布网站（国税庁 法人番号公表サイト）。完整的数据源署名请参阅 `LICENSE.md`、`PROVENANCE.json` 和 `@mailwoman/neural-weights-cjk`。

## 许可证

采用 `AGPL-3.0-only OR LicenseRef-Commercial` 双重许可。商业许可可豁免 AGPL 源码共享义务——请参阅 [mailwoman.post/license](https://mailwoman.post/license)。
