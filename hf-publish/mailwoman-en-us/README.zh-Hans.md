---
license: agpl-3.0
language:
  - en
  - fr
  - de
  - es
  - it
  - pt
  - nl
  - pl
  - ru
  - ar
  - hi
  - ja
  - ko
  - zh
library_name: onnxruntime
pipeline_tag: token-classification
tags:
  - address-parsing
  - ner
  - token-classification
  - sequence-tagging
  - onnx
  - webassembly
  - mailwoman
  - byte-cnn
  - crf
  - geocoding
datasets:
  - sister-software/mailwoman-osm-training-extract
metrics:
  - accuracy
  - f1
---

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

# Mailwoman — 神经网络地址解析器 (v12.6.0)

Mailwoman 是一个经校准、检索增强的邮政地址解析器，在 Node.js 中通过 `onnxruntime-node` 运行，在浏览器和 Cloudflare Workers 中通过 Mailwoman 的 Rust `wasm32-simd128` 内核（`neural-infer-simd.wasm`）运行。发布版本 `v12.6.0`（`v9.4.0-bytestem-global-v094-s42`，随机种子 42，第 80,000 步）是统一的全球多尺度 byte-CNN 主干模型，在拉丁字母、西里尔字母、阿拉伯字母、印度语系文字以及全部七个 CJK 语料库（日本、韩国、台湾和中国）上训练。它在 `v0.9.3-compact` 的基础上扩展了重建的南亚登记册提取数据（`rendered-pk-register` 和 `rendered-bd-register`）、新增的 `rendered-vn-register` 以及覆盖 35 个国家的 `fragment-street-locality`，同时保留了 2 维道路编号通道（`route.rca1`）、CC0 QRank 软目标结果监督、`street-type-lexicon-v4.json` 以及 `de-de`、`es-es` 和 `it-it` 的邮政编码锚点二进制文件。该模型在 npm 上以 `@mailwoman/neural-weights-en-us@12.6.0` 发布（Mailwoman 各区域叠加包共享的基础全球权重图）。

- **在线浏览器演示（仅解析）**：https://huggingface.co/spaces/sister-software/mailwoman
- **完整地理编码器与地图**：https://earth.mailwoman.post
- **文档**：https://mailwoman.post/docs
- **源代码**：https://github.com/sister-software/mailwoman
- **npm 包**：[`mailwoman`](https://www.npmjs.com/package/mailwoman)、[`@mailwoman/neural-weights-en-us`](https://www.npmjs.com/package/@mailwoman/neural-weights-en-us)
- **许可证**：`AGPL-3.0-only OR LicenseRef-Commercial`（参见[许可证](#许可证)部分和 [`LICENSE`](./LICENSE)）

## 用法

### Node.js

```sh
npm install mailwoman @mailwoman/neural-weights-en-us
```

```js
import { AddressParser } from "mailwoman"

const parser = await AddressParser.create()
const result = await parser.parse("350 5th Ave, New York, NY 10118")
console.log(result.components)
```

### 浏览器（Rust `wasm32-simd128` 内核，直接从 Hugging Face 加载）

```js
import { decodeAsJSON } from "@mailwoman/core/decoder"
import { loadNeuralClassifierFromURLs } from "@mailwoman/neural/web/loader"

const base = "https://huggingface.co/sister-software/mailwoman-en-us/resolve/main"
const { classifier, release } = await loadNeuralClassifierFromURLs({
	modelURL: `${base}/model.mwn1`,
	modelCardURL: `${base}/model-card.json`,
	postcodeBinaryURLs: [`${base}/postcode-us.bin`],
	postcodePrefixURLs: [`${base}/postcode-prefix-us.bin`],
	pairIndexURLs: [`${base}/pair-index-us.bin`],
	country: "US",
})

const tree = await classifier.parse("350 5th Ave, New York, NY 10118")
console.log(decodeAsJSON(tree))
await release()
```

加载器会与 `model.onnx` 一并读取 `crf-transitions.json`、`semi-crf-transitions.json`、`anchor-lexicon-v1.json`、`country-surface-lexicon-v1.json`、`street-type-lexicon-v4.json` 和 `locality-surface-lexicon-v7.json`。

## 模型详情

| 字段         | 值                                                                                                                                                                                                    |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 发布版本     | `12.6.0` (`v9.4.0-bytestem-global-v094-s42`, seed 42, step 80,000)                                                                                                                                    |
| 架构         | 多尺度 byte-CNN 主干（窗口 32，最大长度 128）+ 8 层 RoPE/RelPos 编码器（`h=512`，`8H`，`ffn=1536`）+ 第 2 层 10 族 SMEAR LoRA+FiLM 条件调制 + 2 维道路编号通道（`route.rca1`）                        |
| 输出头       | 49 标签统一 BIO 头、联合线性链 CRF（`crf-transitions.json`，默认 Viterbi 解码器）、半马尔可夫片段头（`semi-crf-transitions.json`，可选启用）、58 体系地址系统头，以及基于 CC0 QRank 监督的 6 类结果头 |
| 分词器       | 无需分词器（在 UTF-8 码元窗口上使用 `encoder: "byte-stem"`）                                                                                                                                          |
| 量化方式     | ONNX int8 动态量化，opset 17                                                                                                                                                                          |
| Int8 大小    | 22,989,408 字节 (21.9 MiB)                                                                                                                                                                            |
| FP32 大小    | 90,623,521 字节 (86.4 MiB)                                                                                                                                                                            |
| Int8 MD5     | `6ee0bf2f1be5ced46854522a35051d41`                                                                                                                                                                    |
| Int8 SHA-256 | `fa1ed5327e8ebee8a9c2eacc171dd259570cd9d88b8baeabd09ce26bf4d9e54e`                                                                                                                                    |
| 训练语料     | `v0.9.4-compact`（来自 203 个数据源的 66,612,660 行，第 0 轮抽取了 194 个数据源和 247 个准入国家），批大小 512 训练 80,000 步，余弦调度，从头训练                                                     |
| 溯源信息     | 运行 `mwrun_88596073f409adcce86edc52`，溯源 `mwprov_f8578f98f7556153f456a6ee`（父级 fp32 `mwprov_570fabbfa37f2bfec8148f63`），授权 `mtg_88553b5da439d4f8dc6c584a`                                     |

## 标签集

模型输出 49 个 BIO 标签（`O` 以及覆盖 24 个组件的 `B-`/`I-`）：

`country`, `region`, `locality`, `dependent_locality`, `postcode`, `subregion`, `cedex`, `venue`, `street`, `house_number`, `street_prefix`, `street_suffix`, `unit`, `po_box`, `intersection_a`, `intersection_b`, `prefecture`, `municipality`, `district`, `block`, `sub_block`, `building_number`, `building_name`, `locality_unit`.

## 评测

以下所有测量均以发布的 `12.6.0`（int8）对比已发布的 `12.2.0`（int8 byte-stem）。

### 发布要求 v24 确认集（20,464 条经核验未见行）

- Lean 4 `mw-verify-verdict` 证书已验证（`outcome: pass`，17 项检查全部通过，0 项失败，已排除 10 条已知重叠行）
- 九个目标国家等权精确解析率（8,623 条经核验未见行）：**98.07%**（对比 12.2.0 的 98.07%，−0.00 pp，95% Bonferroni 置信区间 [−0.39, +0.39]，`pass`）
- 地理编码结果（8,623 条经核验未见行）：**85.95%**（对比 12.2.0 的 86.06%，−0.11 pp，95% Bonferroni 置信区间 [−0.42, +0.19]，`pass`）
- 全部 20,464 条经核验未见确认行的总体精确解析率：**99.19%**（20,299 / 20,464 对比 12.2.0 的 99.22% / 20,304，修复 19 条、回退 24 条）

| 检查项 / 国家         | 12.2.0 → 12.6.0 |  行数 |
| --------------------- | --------------: | ----: |
| 美国 (`country-US`)   |   96.5% → 96.5% | 1,000 |
| 意大利 (`country-IT`) |   98.5% → 98.6% | 1,000 |
| 印度 (`country-IN`)   |   92.4% → 93.2% |   632 |
| 西班牙 (`country-ES`) |   95.6% → 94.7% | 1,000 |
| 法国 (`country-FR`)   |   99.9% → 99.9% | 1,000 |
| 德国 (`country-DE`)   |   99.9% → 99.9% | 1,000 |
| GB / AU               | 100.0% → 100.0% | 2,000 |
| 新西兰 (`country-NZ`) |   99.8% → 99.8% |   991 |
| PO Box / CEDEX        | 99.90% → 99.90% | 4,000 |
| Venue + Unit          | 99.60% → 99.49% | 1,762 |
| Country Token         | 99.96% → 99.94% | 5,079 |
| Postal Unit           | 99.90% → 100.0% |   956 |

### 晋级测试集 (`v9.0.0-base`) 与配套测试集

- 通过的底线指标：**18 / 18**（`fr.postcode` **99.9%** 对比 98.8% 底线，`us.micro` **90.0%**，`us.postcode` **98.1%**，`us.locality` **91.0%**，`us.region` **93.4%**，`us.street` **79.4%**）
- 扰动杂乱地址基准（`arena.perturb`，403 行）：**88.0%**
- 法语纯街道名完好率（`fr.bare_street_intact`）：**100.0%**
- 著名地点基准（[`sister-software/mailwoman-famous-places`](https://huggingface.co/datasets/sister-software/mailwoman-famous-places)，760 条查询）：**743 / 760**（97.76%，在 `Eldgjá` 和 `Астана` 上新增 +2 修复，0 回退）
- 配对回归测试集（`1,341` 条用例）：**1,117 / 1,341**（计分 `1,023 / 1,085` 与跟踪 `94`，较 `12.2.0` 的 `1,111 / 1,341` 净增 **+6**）
- 配对 Option 2 目标面板（`PK`、`VN`、`BD`、`S8_street_no_hn`，`n = 1,958`）：`<= 100 m` **53.06% → 55.06%**（`+70 / −31`），`<= 1 km` **74.16% → 77.17%**（`+98 / −39`；`PK` Tier A1 `+5.50 pp`，`S8_street_no_hn` `+4.29 pp`），`<= 5 km` **82.38% → 84.32%**

## 已知局限

- **相较 12.2.0 已报告的 v24 确认集下降项（均在登记阈值内）**：`country-ES` 精确解析从 95.60% 降至 94.70%（主要由 `es-navarra` 从 96.88% 降至 94.06% 导致，9 处回退、0 处修复；`ES` 地理编码从 92.60% 升至 92.70%），无提示 `IN` 地理编码从 80.54% 降至 79.11%（632 行上 −1.42 pp，而有提示 `IN` 精确解析从 92.41% 升至 93.20%），`venue_unit` 从 99.60% 降至 99.49%（1,762 行中修复 3 条 / 回退 5 条），`country_token` 从 99.96% 降至 99.94%（5,079 行中修复 0 条 / 回退 1 条）。
- **孤立街道名与城市-区域同形词**：诸如 `Unter den Linden` 或 `Zurich, Switzerland` 等缺乏上下文的短字符串可能互换 `street`/`locality`/`region` 标签。
- **中文、日文和韩文地址**：`12.6.0` 可在统一的 `byte-stem` 计算图上直接解析原生 JP、KR、TW 和 CN 地址，无需 `@mailwoman/neural-weights-cjk`。

## 文件

| 文件                                                             | 用途                                                                               |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `model.onnx`                                                     | Int8 动态量化 byte-stem ONNX 分类器                                                |
| `model-card.json`                                                | 机器可读模型卡（`labels`、`requires`、`address_systems`、`outcomes`、`files_md5`） |
| `crf-transitions.json`                                           | 用于 Viterbi 解码的线性链 CRF 转移矩阵                                             |
| `semi-crf-transitions.json`                                      | 用于可选片段解码的半马尔可夫 CRF 转移矩阵                                          |
| `grammar-families.json`                                          | 用于 SMEAR LoRA+FiLM 条件调制的语法族表                                            |
| `anchor-lexicon-v1.json`                                         | 地名录锚点软输入词典                                                               |
| `country-surface-lexicon-v1.json`                                | 国家表层形式软输入词典                                                             |
| `street-type-lexicon-v4.json`                                    | 道路类型证据词典                                                                   |
| `locality-surface-lexicon-v7.json`                               | 地区表层形式证据词典                                                               |
| `postcode-us.bin`, `postcode-prefix-us.bin`, `pair-index-us.bin` | 美国检索软输入二进制文件                                                           |
| `LICENSE`                                                        | 完整双重许可声明与训练数据署名                                                     |
| `PROVENANCE.json`                                                | 产物摘要、署名条目与已记录的缺口                                                   |

## 训练数据与 ODbL 1.0 要约

训练语料 `v0.9.4-compact` 结合了开放国家地址登记册、OpenAddresses 子集、BAN (Licence Ouverte 2.0)、OS Open Names (OGL-UK-3.0)、TIGER/Line（美国公共领域）、Who's On First、Overture Maps、日本/韩国/台湾公共地址与企业登记册（`overture-jp`、`houjin-jp`、`juso-kr`、`localdata-kr`、`overture-tw`、`gcis-tw`）、中国组织单位模式（`coarse-placer-cn-units`）、重建的南亚与东南亚登记册提取数据（`rendered-pk-register`、`rendered-bd-register`、`rendered-vn-register`）、覆盖 35 个国家的 `fragment-street-locality` 以及 OpenStreetMap 提取数据。完整的逐源署名信息见 [`LICENSE`](./LICENSE) 和 [`PROVENANCE.json`](./PROVENANCE.json)。

- **OpenStreetMap 署名**：© OpenStreetMap contributors，采用 [Open Database License (ODbL) 1.0](https://opendatacommons.org/licenses/odbl/1-0/) 许可。
- **ODbL 1.0 section 4.6(a) 要约**：源自 OpenStreetMap 的训练提取数据以机器可读的 Parquet 格式发布于 [`sister-software/mailwoman-osm-training-extract`](https://huggingface.co/datasets/sister-software/mailwoman-osm-training-extract)。

## 许可证

本模型采用 **`AGPL-3.0-only OR LicenseRef-Commercial`** 双重许可。Hugging Face 的 YAML 元数据仅接受单一主许可标识符（`license: agpl-3.0`）；由 Nirrius LLC (d/b/a Sister Software) 授予的商业许可选项按 [`LICENSE`](./LICENSE) 中所述适用。

- 开源条款：https://github.com/sister-software/mailwoman/blob/main/LICENSE.md
- 商业条款：https://mailwoman.post/license/terms/commercial-2027-01

在两种许可分支下，第三方训练数据署名和 ODbL 义务均继续受其各自许可证管辖。

## 引用

```bibtex
@software{mailwoman2026,
  title = {Mailwoman: Neural Address Parser},
  author = {Ellis, Teffen and contributors},
  year = {2026},
  version = {12.6.0},
  url = {https://github.com/sister-software/mailwoman},
  license = {AGPL-3.0-only OR LicenseRef-Commercial}
}
```
