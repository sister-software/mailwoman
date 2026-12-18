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

# @mailwoman/corpus

构建字符对齐的 BIO 序列标注数据集，用于训练邮政地址解析器。该包将各国地址适配器、合成压力生成器、许可证策略检查以及全球地址源登记表整合到同一流水线中。

## 安装

```sh
npm install @mailwoman/corpus
```

## 快速开始

```ts
import { buildCorpus, RECIPES_BY_NAME, runAdapter } from "@mailwoman/corpus"
import { readAddressSourceRegister } from "@mailwoman/corpus/source-register"
import type { CanonicalRow, LabeledRow } from "@mailwoman/corpus/types"
import { alignRow } from "@mailwoman/corpus/utils"
```

通过 [`mailwoman`](https://www.npmjs.com/package/mailwoman) CLI 运行数据抓取和合成配方：

```sh
mailwoman corpus fetch geonames-postal
mailwoman corpus recipe boundary-stress --count 10000 --out /tmp/boundary-stress.jsonl
```

## 支持的数据源家族

| 数据源         | 作用                                                         |
| -------------- | ------------------------------------------------------------ |
| 国家地址登记库 | 权威政府地址数据集，如法国 BAN、澳大利亚 G-NAF 和韩国 Juso。 |
| OpenAddresses  | 涵盖数十个司法管辖区的开放政府地址点目录。                   |
| US NAD         | 美国国家地址数据库（US National Address Database）记录。     |
| libpostal      | 多语言街道、地点和邮政组件词典。                             |
| Overture Maps  | 全球地址主题提取数据。                                       |
| 合成配方       | 生成边界压力、顺序变体和大小写变化训练行。                   |
| OpenStreetMap  | 可选的 ODbL 提取数据，在无相同方式共享策略下自动排除。       |

## 核心功能

- **字符偏移 BIO 对齐（`alignRow`）：** 直接针对原始地址字符串（而非规范化副本）对齐组件跨度，并将对齐失败的行隔离，避免产生噪声标签。
- **来源溯源与角色：** 为每一行标记 `SourceProvenance`（`source`、`source_id`、`corpus_version`、`license`）以及明确的 `AddressRole`（物业地址、通信地址、设施、执业场所或注册办事处）。
- **许可证策略执行：** 在构建时评估记录的 SPDX 许可证表达式，使 `--license-policy share-alike-free` 能够在行进入训练集划分前拦截相同方式共享或含糊授权的数据。
- **全球地址源登记表（`@mailwoman/corpus/source-register`）：** 追踪 250 个 ISO 司法管辖区和数百个候选地址源，并提供可审计的 `ingestEligibilityProblems()` 检查。
- **公共设施数据导入：** 为 `mailwoman gazetteer build structures` 提供官方设施和邮局列表。

## 相关包

- [`@mailwoman/neural`](https://www.npmjs.com/package/@mailwoman/neural) 加载并运行已训练的地址解析模型。
- [`@mailwoman/gazetteer`](https://www.npmjs.com/package/@mailwoman/gazetteer) 构建行政区划、邮政编码和 POI 数据库。
- [`mailwoman`](https://www.npmjs.com/package/mailwoman) 提供完整的 CLI 和解析库。

## 许可证

采用 `AGPL-3.0-only OR LicenseRef-Commercial` 双重许可。商业许可免除 AGPL 源代码共享义务 — 详见 [mailwoman.post/license](https://mailwoman.post/license)。
