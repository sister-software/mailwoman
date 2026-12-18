---
license: agpl-3.0
language:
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
  - mailwoman
  - japanese
  - korean
  - chinese
  - geocoding
metrics:
  - accuracy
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

# Mailwoman — 神经地址解析器（CJK：日语、韩语和中文）

Mailwoman 模型家族中的字符路径成员：包含一个 ONNX 计算图（`v0.0.3`，`v8-cjk-regs` 第 8,000 步）、一个固定的 4,451 字符词表，以及面向日本、韩国、台湾和中国大陆地址的 49 标签 BIO 分类头。该模型以 `@mailwoman/neural-weights-cjk` 发布在 npm 上（与 `mailwoman@12.0.0` 同步），在 Node.js 中通过 `@mailwoman/neural`（`onnxruntime-node`）运行。如需在浏览器中用单一模型完成覆盖拉丁文、西里尔文、阿拉伯文、印度系文字和 CJK 的推理，请搭配 `WebNeuralWASMRunner` 使用统一全球字节主干模型（`sister-software/mailwoman-en-us` `model.mwn1`）。

- **浏览器在线演示（仅解析）**：https://huggingface.co/spaces/sister-software/mailwoman
- **完整地理编码器与地图**：https://earth.mailwoman.post
- **文档**：https://mailwoman.post/docs
- **源代码**：https://github.com/sister-software/mailwoman
- **拉丁文及全球配套模型**：[`sister-software/mailwoman-en-us`](https://huggingface.co/sister-software/mailwoman-en-us)
- **许可证**：`AGPL-3.0-only OR LicenseRef-Commercial`（见 [`LICENSE`](./LICENSE)）

## 使用方法

### Node.js

```sh
npm install mailwoman @mailwoman/neural-weights-cjk
```

```js
import { NeuralAddressClassifier } from "@mailwoman/neural"

const classifier = await NeuralAddressClassifier.loadFromWeights({ locale: "ja-JP" })
await classifier.parseJSON("東京都千代田区丸の内1丁目9-1")
// { prefecture: "東京都", municipality: "千代田区", district: "丸の内", block: "1丁目", house_number: "9-1" }
```

该模型不使用 SentencePiece 分词器：编码器按每个 Unicode 码位生成一个单元，并在 `char-vocab.json` 上附加 ±3 字符上下文窗口。计算图输入为 `char_ids`（`int64`，`batch × sequence × 7`）和 `attention_mask`（`int64`，`batch × sequence`），输出为 `logits`（`batch × sequence × 49`）。

## 模型详情

| 字段       | 值                                                                   |
| ---------- | -------------------------------------------------------------------- |
| 卡片版本   | `0.0.3`（`v8-cjk-regs`，seed 42，第 8,000 步，随 npm `12.0.0` 发布） |
| 架构       | Transformer 编码器（`h=384`，4L，6H，`ffn=1536`），64-d 字符嵌入     |
| 参数量     | 7,551,857                                                            |
| 词表       | 4,451 个字符（`<pad>` 0，`<unk>` 1，按码位排序）                     |
| 最大单元数 | 96                                                                   |
| 输出标签   | 49（1 个 `O` + 24 个 BIO 标签 × 2），标签集 `stage3-cjk`             |
| 精度       | fp32（31,201,690 字节 / 29.8 MiB）                                   |
| 模型 MD5   | `a876d99a1ce90faf1b3be5ab17ada97b`                                   |
| 词表 MD5   | `0fa613bcf93677f129e08f993bdf02c2`                                   |
| ONNX opset | 18                                                                   |

该标签集在拉丁文 `stage3` 标签的基础上扩展了日本地址层级（`prefecture`、`municipality`、`district`、`block`、`sub_block`、`building_number`、`building_name`）以及中国组织层级（`locality_unit`）。

## 训练与评估

模型从零开始训练（`v8-cjk-regs`，seed 42，8,000 步，batch 256，bf16，cosine），训练数据包括：2,000,000 条由 Overture Maps 地址按五种格式生成的日本数据（邮政格式、阿拉伯数字丁目、紧凑折叠编号、带限定词格式以及市区町村假名读音）；2,000,000 条来自韩国国家道路名地址名录（주소DB）的七种格式数据（官方格式、含建筑名、无 동、邮编前置、简写行政区、无空格格式及地番格式）；2,000,000 条来自 Overture Maps 的五种格式台湾数据（官方格式、无 村里、加空格格式、无 縣市及含楼层单元格式）；1,666,000 条来自三个政府名录（韩国许可名录、台湾公司名录、日本法人编号）并在训练前与对应名录对齐的类型化商业地址；以及 126 条中文组织单位行。韩国和台湾地址复用现有 BIO 标签：시/도 和 縣市 映射为 `region`，시군구 和 鄉鎮市區 映射为 `subregion`，읍면동/리 和 村里 映射为 `dependent_locality`，道路或街道名映射为 `street`，建筑号或门牌号映射为 `house_number`，楼层或子编号映射为 `unit`。

| 评估基准                                                                                  |                          结果 |
| ----------------------------------------------------------------------------------------- | ----------------------------: |
| 日本基准（20,000 行，82 个留出市区町村）：15 km 内原生格式可接受率                        |                        0.9954 |
| 日本各标签片段精确匹配：prefecture / municipality / district / house_number               | 1.000 / 0.997 / 0.989 / 0.990 |
| 韩国基准（20,000 行，26 个留出 시군구）：region / subregion / dependent_locality 精确匹配 |         1.000 / 0.998 / 0.998 |
| 韩国基准：street / house_number / postcode 精确匹配                                       |         0.999 / 1.000 / 1.000 |
| 台湾基准（20,000 行，28 个留出 鄉鎮市區）：region / subregion / street / house_number     | 1.000 / 1.000 / 0.999 / 0.999 |
| 日本法人名录基准（3,193 条类型化记录）：district / building_name / house_number           |         0.983 / 0.988 / 0.984 |
| 韩国许可名录基准（3,522 条类型化记录）：dependent_locality / house_number / venue         |         0.999 / 0.999 / 0.973 |
| 中文基准（14 行）：`locality_unit` 片段精确匹配                                           |                         13/14 |

中文子集为数据规模受限的补充层（总计 126 条标注行）。该结果仅作为实测读数报告，而非通用基准声明。评估记录保存在仓库的 `docs/records/evals/` 目录下。

## 文件清单

| 文件              | 用途                                            |
| ----------------- | ----------------------------------------------- |
| `model.onnx`      | `char_ids` 与 `attention_mask` 对应的分类计算图 |
| `char-vocab.json` | 固定的 4,451 字符词表                           |
| `model-card.json` | 供运行时读取的机器可读模型卡片                  |
| `LICENSE`         | 完整双许可证声明                                |
| `PROVENANCE.json` | 产物摘要与已记录的训练归属信息                  |

## 数据归属

Japanese address data © Overture Maps Foundation contributors (Addresses theme, under upstream register terms); administrative names from Who's On First. Japanese corporate-number register from 国税庁 法人番号公表サイト (National Tax Agency, Corporate Number Publication Site); the three published fields are free for anyone to use under the site's 利用規約.

Korean road-name address data (주소DB) from 행정안전부 (Ministry of the Interior and Safety), 도로명주소 (juso.go.kr), under 공공누리 제1유형 (KOGL Type 1). That license requires attribution and permits commercial use, derivatives, and redistribution. Korean permit registry from 행정안전부, 지방행정인허가데이터 (localdata.go.kr), 이용허락범위 제한 없음.

Taiwanese address data © Overture Maps Foundation contributors (Addresses theme, Overture release 2026-06-17.0), from OpenAddresses under the 政府資料開放授權條款－第1版 (Open Government Data License, Taiwan, v1.0). That license requires this attribution:

- New Taipei City Government Civil Affairs Bureau
- Taichung City Government Civil Affairs Bureau
- Kaohsiung City Government Civil Affairs Bureau
- Taipei City Government Civil Affairs Bureau
- Taoyuan City Government Civil Affairs Bureau
- Tainan City Government Civil Affairs Bureau
- Changhua County Government Civil Affairs Office
- Pingtung County Government
- Yunlin County Government
- Hsinchu County Civil Affairs Office
- Miaoli Civil Affairs Office
- Hsinchu City Civil Affairs Office
- Keelung City Government Civil Affairs Bureau
- Penghu County Government
- Kinmen County Civil Affairs Office

Taiwanese company register from 經濟部商業發展署 (Ministry of Economic Affairs, Administration for Commerce Development) under the same license.

## 许可证

本模型采用 **`AGPL-3.0-only OR LicenseRef-Commercial`** 双重许可。Hugging Face 的 YAML 元数据仅接受单一主许可证标识符（`license: agpl-3.0`）；由 Nirrius LLC (d/b/a Sister Software) 提供的商业许可选项按 [`LICENSE`](./LICENSE) 中的条款适用。

- 开源条款：https://github.com/sister-software/mailwoman/blob/main/LICENSE.md
- 商业条款：https://mailwoman.post/license/terms/commercial-2027-01
