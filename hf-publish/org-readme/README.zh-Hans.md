---
title: Sister Software
emoji: 📬
colorFrom: blue
colorTo: indigo
sdk: static
pinned: false
---

<p align="center">
  <a href="./README.md"><img src="https://mailwoman.post/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="https://mailwoman.post/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://mailwoman.post/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://mailwoman.post/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="https://mailwoman.post/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://mailwoman.post/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://mailwoman.post/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hans-active.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://mailwoman.post/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://mailwoman.post/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# Sister Software

Sister Software 开发 [**Mailwoman**](https://github.com/sister-software/mailwoman)，一个经校准、检索增强的神经网络邮政地址解析器与开放数据地理编码器，可在 Node.js 中本地运行，也可通过 ONNX Runtime Web 直接在浏览器中运行。

- **交互式地图与完整地理编码器**：[earth.mailwoman.post](https://earth.mailwoman.post)
- **Hugging Face 上的纯解析浏览器演示**：[sister-software/mailwoman](https://huggingface.co/spaces/sister-software/mailwoman)
- **文档**：[mailwoman.post/docs](https://mailwoman.post/docs)
- **源代码**：[github.com/sister-software/mailwoman](https://github.com/sister-software/mailwoman)
- **npm**：[`mailwoman`](https://www.npmjs.com/package/mailwoman)

## 模型

| 仓库                                                                                        | 发布版本                | 架构                                                        | 覆盖范围                                 |
| ------------------------------------------------------------------------------------------- | ----------------------- | ----------------------------------------------------------- | ---------------------------------------- |
| [`sister-software/mailwoman-en-us`](https://huggingface.co/sister-software/mailwoman-en-us) | `v12.0.0`               | Byte-CNN stem + 8 层 RoPE/RelPos + CRF (21.9 MiB int8 ONNX) | 覆盖 143+ 个国家的全球及拉丁字母邮政地址 |
| [`sister-software/mailwoman-cjk`](https://huggingface.co/sister-software/mailwoman-cjk)     | `v0.0.3` (npm `12.0.0`) | 字符窗口 Transformer (29.8 MiB fp32 ONNX, 4,451 个字符)     | 日本、韩国、台湾和中国地址               |

两个模型均采用 **`AGPL-3.0-only OR LicenseRef-Commercial`** 双重许可。商业许可由 Nirrius LLC (d/b/a Sister Software) 在 [mailwoman.post/license/terms/commercial-2027-01](https://mailwoman.post/license/terms/commercial-2027-01) 授予。

## 开放数据集与 ODbL 1.0 Section 4.6 要约

| 数据集                                                                                                                             | 许可证      | 描述                                                                              |
| ---------------------------------------------------------------------------------------------------------------------------------- | ----------- | --------------------------------------------------------------------------------- |
| [`sister-software/mailwoman-overture-divisions`](https://huggingface.co/datasets/sister-software/mailwoman-overture-divisions)     | `ODbL-1.0`  | Mailwoman 候选地名录中的 Overture Divisions 独立部分 (ODbL 1.0 section 4.6 offer) |
| [`sister-software/mailwoman-osm-training-extract`](https://huggingface.co/datasets/sister-software/mailwoman-osm-training-extract) | `ODbL-1.0`  | 源自 OpenStreetMap 的 Parquet 训练提取数据 (ODbL 1.0 section 4.6(a) offer)        |
| [`sister-software/mailwoman-osm-ni-postcode-fold`](https://huggingface.co/datasets/sister-software/mailwoman-osm-ni-postcode-fold) | `ODbL-1.0`  | 来自候选地名录的北爱尔兰 BT 单元邮政编码行 (ODbL 1.0 section 4.6(a) offer)        |
| [`sister-software/mailwoman-famous-places`](https://huggingface.co/datasets/sister-software/mailwoman-famous-places)               | `CC0-1.0`   | 源自 Wikidata 的 760 条查询多语言评测集，涵盖世界首都、地标与自然景观             |
| [`sister-software/mailwoman-wof-gazetteer`](https://huggingface.co/datasets/sister-software/mailwoman-wof-gazetteer)               | `CC-BY-4.0` | 覆盖 7 个国家的历史 Who's On First 行政地名录及各区域 FST 二进制文件              |
