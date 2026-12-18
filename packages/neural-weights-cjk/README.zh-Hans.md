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

# @mailwoman/neural-weights-cjk

面向 [Mailwoman](https://mailwoman.post) 的基础字符级神经地址解析器权重，使用单个模型覆盖日文、韩文、繁体中文（台湾）和简体中文文字。此纯数据包采用直接的 Unicode 字符词表，无需 SentencePiece 分词器，并作为 `@mailwoman/neural-weights-ja-jp` 和 `@mailwoman/neural-weights-zh-cn` 的基础权重包。

## 安装

默认的全局 `@mailwoman/neural-weights-en-us` 字节主干（byte-stem）模型已在内置 Rust 运行时上原生支持 CJK 文字，无需 `onnxruntime-node`。仅当您显式使用独立的 CJK 字符图时，才需要安装此旧版字符级权重包以及可选的 peer 依赖 `onnxruntime-node`：

```sh
npm install mailwoman @mailwoman/neural-weights-cjk onnxruntime-node
```

## 用法

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser({ locale: "ja-JP" })
const { tree } = await parser.parse("東京都千代田区丸の内1丁目9-1")
console.log(decodeAsJSON(tree))
```

```sh
mailwoman parse "東京都千代田区丸の内1丁目9-1" --locale ja-JP
```

## 此包含有的内容

- **字符级 ONNX 模型：** `model.onnx`，在日文、韩文和中文解析之间共享，无需外部通道输入。
- **字符词表：** `char-vocab.json`，直接映射 Unicode 码位，无需 SentencePiece 分词器。
- **元数据与来源信息：** `model-card.json`、`PROVENANCE.json` 和 `LICENSE.md`。

## 数据来源与署名

此模型的训练数据整合了公开的地址与行政区划登记数据：

- **日本：** 地址数据 © Overture Maps Foundation contributors (https://docs.overturemaps.org/attribution/)，行政区划名称来自 Who's On First (https://whosonfirst.org/docs/licenses/)，法人编号数据来自 National Tax Agency Corporate Number Publication Site（国税庁 法人番号公表サイト）。
- **韩国：** 道路名地址数据（도로명주소, 주소DB）与地方行政许可数据（지방행정인허가데이터）来自 Ministry of the Interior and Safety（행정안전부），采用 Korea Open Government License Type 1（공공누리 제1유형）许可。
- **台湾：** 地址数据 © Overture Maps Foundation contributors，源自 OpenAddresses，采用 Open Government Data License, Taiwan, v1.0（政府資料開放授權條款－第1版）：New Taipei City Government Civil Affairs Bureau、Taichung City Government Civil Affairs Bureau、Kaohsiung City Government Civil Affairs Bureau、Taipei City Government Civil Affairs Bureau、Taoyuan City Government Civil Affairs Bureau、Tainan City Government Civil Affairs Bureau、Changhua County Government Civil Affairs Office、Pingtung County Government、Yunlin County Government、Hsinchu County Civil Affairs Office、Miaoli Civil Affairs Office、Hsinchu City Civil Affairs Office、Keelung City Government Civil Affairs Bureau、Penghu County Government 以及 Kinmen County Civil Affairs Office。公司登记数据来自 Ministry of Economic Affairs, Administration for Commerce Development（經濟部商業發展署）。

完整的数据来源详情请参阅此包中的 `LICENSE.md` 和 `PROVENANCE.json`。

## 许可证

采用 `AGPL-3.0-only OR LicenseRef-Commercial` 双重许可。商业许可可豁免 AGPL 源代码共享义务 — 详见 [mailwoman.post/license](https://mailwoman.post/license)。
