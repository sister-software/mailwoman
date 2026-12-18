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

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/static/img/mailwoman-seal-magenta.svg">
    <img src="docs/static/img/mailwoman-seal-navy.svg" alt="" width="96" height="96">
  </picture>
</p>

<h1 align="center">Mailwoman</h1>

<p align="center"><strong>一个经过概率校准、检索增强的邮政地址解析器。</strong></p>

<p align="center">
  <a href="https://www.npmjs.com/package/mailwoman"><img alt="npm version" src="https://img.shields.io/npm/v/mailwoman?color=ff00b0&label=npm"></a>
  <a href="https://github.com/sister-software/mailwoman/actions/workflows/test.yml"><img alt="Tests" src="https://img.shields.io/github/actions/workflow/status/sister-software/mailwoman/test.yml?branch=main&label=tests"></a>
  <a href="https://www.bestpractices.dev/projects/13577"><img alt="OpenSSF Best Practices" src="https://www.bestpractices.dev/projects/13577/badge"></a>
  <img alt="license" src="https://img.shields.io/npm/l/mailwoman?color=663399">
  <img alt="node version" src="https://img.shields.io/node/v/mailwoman?color=339933">
</p>

<p align="center">
  <a href="https://mailwoman.post/demo"><strong>在线演示</strong></a> ·
  <a href="https://mailwoman.post">文档与博客</a> ·
  <a href="https://mailwoman.post/start">快速上手</a>
</p>

<p align="center">
  <img src="docs/static/img/readme-terminal.svg" alt="终端会话示例：npx mailwoman parse 将自由文本地址解析为结构化 JSON 组件" width="760">
</p>

Mailwoman 将自由文本邮政地址解析为结构化组件（门牌号、街道、城镇/城市、省/州、邮政编码、国家/地区），并借助开放地名录将其解析为地理坐标。它采用一个轻量级 Transformer 编码器（约 3000 万参数），在 33 标签体系上执行 BIO 词元分类。它**不是**大语言模型（LLM），也不包含任何生成式组件，而是执行传统的实体识别任务——这种方式尤其适合短小且具备结构规律的字符串。

它同时支持 Node.js 与浏览器环境，无需部署 Elasticsearch，也无需安装数 GB 的 libpostal 数据。模型体积约 30 MB，可基于 SQLite 地名录按当前可用的最精细层级解析坐标：行政区、邮政编码、街道，或建筑屋顶级坐标（美国与法国国家地址登记库）。

```sh
npx mailwoman parse "1600 Amphitheatre Parkway, Mountain View, CA 94043"
```

## 安装

```sh npm2yarn
npm install mailwoman
```

此命令会安装 CLI 工具、神经网络运行时以及美式英语模型权重。如需解析法语地址，请额外安装 `@mailwoman/neural-weights-fr-fr`；如需坐标解析，请添加 `@mailwoman/resolver-wof-sqlite`。

> [!IMPORTANT]
> 需要 Node.js ≥ 24.18.0。

## 命令行工具（CLI）

```sh
# Parse an address into components
mailwoman parse "350 5th Ave, New York, NY 10118"

# Other output formats
mailwoman parse "350 5th Ave, New York, NY 10118" --format tuple   # or: xml, outline

# Resolve components to a Who's On First place + coordinate (needs a gazetteer DB)
mailwoman parse "350 5th Ave, New York, NY 10118" --resolve --resolve-db ./wof.sqlite

# Geocode (admin/postcode coordinate)
mailwoman geocode "1600 Amphitheatre Pkwy, Mountain View, CA 94043"
```

## 编程库

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser()

const { tree } = await parser.parse("1600 Amphitheatre Parkway, Mountain View, CA 94043")
console.log(decodeAsJSON(tree))
// { region: "CA", locality: "Mountain View", street: "Amphitheatre",
//   house_number: "1600", street_suffix: "Parkway", postcode: "94043" }
```

关于库接口与 CLI 的详细用法，请参阅 [`mailwoman` 包的 README](./packages/mailwoman/README.md)。[首次解析指南](https://mailwoman.post/start)展示了完整的实际调用示例，[库参考文档](https://mailwoman.post/reference/library)列出了所有已发布的公开接口。

## 即插即用服务

如果你已有一套地理编码技术栈，以下三个 HTTP 服务原生兼容现有客户端使用的通信协议，无需 PostgreSQL、Elasticsearch 或 `osm2pgsql` 数据导入：

| 包名                                           | 兼容协议                                        | 启动命令                         |
| ---------------------------------------------- | ----------------------------------------------- | -------------------------------- |
| [`@mailwoman/nominatim`](./packages/nominatim) | Nominatim — `/search`、`/reverse`、`/status`    | `npx @mailwoman/nominatim serve` |
| [`@mailwoman/photon`](./packages/photon)       | Photon 自动补全 — `/api`、`/reverse`（GeoJSON） | `npx @mailwoman/photon serve`    |
| [`@mailwoman/libpostal`](./packages/libpostal) | libpostal — `/parse`、`/expand`（无需地名录）   | `npx @mailwoman/libpostal serve` |

将 geopy 的 `Nominatim(domain="localhost:8080")` 指向第一个服务，即可无缝继续使用正向与反向地理编码。API 会返回 OpenCage 风格的 `annotations` 区块，包含 IANA 时区、UN/LOCODE、欧盟 NUTS 编码、坐标格式、日出日落时间及货币信息，由 [`@mailwoman/annotations`](./annotations) 负责组装。同时还提供托管的 Photon 兼容端点供在线体验：

```sh
curl "https://photon.mailwoman.post/api?q=berlin&limit=3"
```

三个服务的 OpenAPI 3.1 规范随各自软件包一同发布，也可访问 [mailwoman.post/openapi](https://mailwoman.post/openapi/photon.yaml) 查阅。

## 方案对比

下表比较各系统运行所需的资源与能力，不涉及准确率对比。Mailwoman 最初派生自 Pelias Parser，并为另外三种系统提供协议兼容的即插即用替代服务。

|                          | Mailwoman                     | libpostal        | Nominatim             | Photon                        |
| ------------------------ | ----------------------------- | ---------------- | --------------------- | ----------------------------- |
| 资源占用                 | ~30 MB 模型 + SQLite 地名录   | 数 GB 数据文件   | PostgreSQL + 全球导入 | Elasticsearch/OpenSearch 索引 |
| 浏览器运行               | 支持（WebGPU / WASM）         | 不支持           | 不支持                | 不支持                        |
| 解析 → 标注组件          | 支持，带校准置信度            | 支持             | —                     | —                             |
| 正向 + 反向地理编码      | 支持（Who's On First 地名录） | 不支持（仅解析） | 支持                  | 支持                          |
| 自动补全 / 输入联想      | 支持（兼容 Photon API）       | 不支持           | 不支持                | 支持                          |
| 扩展注释（时区、货币等） | 支持，OpenCage 风格区块       | 不支持           | 不支持                | 不支持                        |

## 工作原理

整个解析流程拆分为两部分：

- **模型负责学习地址语法。** 从零开始在多样化的真实与合成地址语料上训练序列标注模型，由它判断哪个片段属于街道、城镇或邮政编码。
- **地名录负责提供地理知识。** 带有溯源记录的 Who's On First 数据库将解析后的组件匹配到真实世界的地点与坐标。

推理时，地名录知识以*软输入特征*（锚点）的形式输入模型：这些特征为模型决策提供参考，而不会硬性覆盖模型输出。如果你熟悉大语言模型领域的 RAG，可以将其理解为面向词元分类的 RAG。解析器返回的置信度均经过概率校准——当它给出 `0.88` 时，其预测在约 88% 的情况下是正确的。

欲了解更完整的原理说明，请阅读 [什么是 Mailwoman](https://mailwoman.post/product)。

## 地区覆盖

只有经过坐标级评测验证的地区才会列入下表。

| 层级                        | 覆盖地区                                               | 评测依据                                                                                         |
| --------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| **1 — 一级支持，强制底线**  | US, FR                                                 | 每次发布均受分标签评测底线约束。FR 坐标测试集（n=3000）：解析率 100%，resolved-p90 为 6.6 km     |
| **2 — 已训练 + 坐标评测集** | IT, PT, PL, AT, CZ, DE, AU, BE, ES, NL, CH, HR, DK, FI | 各地区独立坐标测试集（各 n=1000），整体 resolved-p90 ≤ 10 km，其中 NL 的 resolved-p50 为 0.05 km |
| **3 — 已训练，初步测量**    | NO, SE                                                 | 已建立坐标评测集，其余错误模式仍在分析排查中。                                                   |

[浏览器在线演示](https://mailwoman.post/demo)覆盖同样的地区范围。各国详细评测数据请参阅[范围说明](./docs/engineering/SCOPE.mdx)与[评测报告](./docs/records/evals/)。

## 面向智能体的兴趣点（POI）与空间查询

并非所有地理查询都是地址。“伦敦的中餐馆”属于区域检索，而“哪些欧洲国家的人均中餐馆数量最多？”则属于对比型空间聚合。Mailwoman 通过 `poi.db`（封装的 Overture Places 空间图层）解析单个场所查询，并通过 `poi-rollups.db`（与 `poi.db` 并排生成，命令为 `mailwoman gazetteer build poi rollups`）回答城市、地区及国家级的排名查询。对于缺乏宽松许可数据源的类别（例如消防栓、邮筒），系统会主动拒答，而不会返回一个看似有效实则为空的结果。

[`@mailwoman/mcp`](./packages/mcp) 通过 stdio 为 Codex CLI、Claude Code 及其他 MCP 客户端提供七个默认只读工具：`mailwoman_parse`、`mailwoman_geocode`、`mailwoman_places_in_bbox`、`mailwoman_poi_search`、`mailwoman_poi_aggregate`、`mailwoman_overpass_export` 和 `mailwoman_layer_manifest`。其中，`mailwoman_poi_aggregate` 会按 `source_present` 口径报告观测下界计数、规范的 Who's On First 人口分母、同类占比（`chinese_restaurant / restaurant`）、明确的跨洲归属元数据，以及在覆盖不均或分类粒度可能影响排名时返回结构化的溯因假设（`fact`、`deduction`、`estimate`、`hypothesis`）。

```sh
# Search individual venues in or near a place
mailwoman poi "gas station near Springfield, IL" --db poi.db

# List administrative places intersecting a WGS-84 bounding box
mailwoman places --bbox=-0.2,51.45,0.05,51.55 --depth locality --format text

# Build the sealed poi-rollups.db sidecar for multi-city and multi-country rankings
mailwoman gazetteer build poi rollups
```

详情请查阅 [MCP 配置指南](https://mailwoman.post/guides/use-mcp)、[POI 排名与聚合指南](https://mailwoman.post/guides/aggregate-pois)以及[边界框地点查询指南](https://mailwoman.post/guides/find-places-in-bbox)。

## 解析与地理编码之外

`mailwoman` 是 `@mailwoman/*` 工具集的主入口。其他扩展包涵盖以下功能：

| 包名                                                  | 功能说明                                                                     |
| ----------------------------------------------------- | ---------------------------------------------------------------------------- |
| [`@mailwoman/match`](./match)                         | 地理编码优先的记录匹配器：分块 → 打分 → 聚类（Fellegi-Sunter 模型）          |
| [`@mailwoman/entity-resolution`](./entity-resolution) | 将杂乱的地址记录解析为带地理编码的实体，支持导出 GeoJSON                     |
| [`@mailwoman/address-id`](./address-id)               | 用于表关联与去重的稳定地址主键（`<state>.<H3-cell>.<hash>`）                 |
| [`@mailwoman/annotations`](./annotations)             | 驱动即插即用服务的 OpenCage 风格注释组装器                                   |
| [`@mailwoman/timezone-lookup`](./timezone-lookup)     | 坐标 → IANA 时区（基于 `node:sqlite` 的点在多边形内判定）                    |
| [`@mailwoman/un-locode-lookup`](./un-locode-lookup)   | 地点 → UN/LOCODE 国际贸易地点代码                                            |
| [`@mailwoman/nuts-lookup`](./nuts-lookup)             | 欧盟坐标 → NUTS 统计区域代码                                                 |
| [`@mailwoman/codex`](./codex)                         | 邮政地址格式化工具（组件 → 按国家规范排版）及其底层参考数据                  |
| [`@mailwoman/mcp`](./packages/mcp)                    | 通过 stdio 向智能体暴露解析、地理编码、POI 搜索与 OverpassQL 导出的 MCP 服务 |
| [`@mailwoman/poi-taxonomy`](./poi-taxonomy)           | 支撑 POI 查询识别的类别词典：Overture 分类快照与同义词表                     |

## 许可证

Mailwoman 采用双重许可模式：

- **[AGPL-3.0-only](https://www.gnu.org/licenses/AGPL-3.0.html)**（开源用途）。你可以自由使用、修改和再分发本软件，但必须公开你的修改；若通过网络提供服务，亦须开放源代码。
- **商业许可证**（闭源或商业用途），可免除 AGPL 的源码共享义务。请联系 `hello@sister.software`。

版本更新日志发布于 [GitHub Releases 页面](https://github.com/sister-software/mailwoman/releases)。欧盟官方源码镜像托管在 [openCode](https://gitlab.opencode.de/sister-software/mailwoman)，预训练模型权重发布于 [Hugging Face](https://huggingface.co/sister-software)。Mailwoman 同时收录于 [Interoperable Europe 开源软件目录](https://interoperable-europe.ec.europa.eu/eu-oss-catalogue/solutions/mailwoman)，并在 [OpenStreetMap Wiki](https://wiki.openstreetmap.org/wiki/Mailwoman) 上设有文档条目。

[隐私政策](https://mailwoman.post/privacy)说明了我们收集与不收集的数据范围。资助方与赞助方可以查阅机器可读的 [funding.json](https://mailwoman.post/funding.json)。关于治理规则与下架流程，请参阅[社区准则](https://mailwoman.post/community-guidelines)、[数据提取指南](https://mailwoman.post/data-extraction-guidelines)、[版权下架](https://mailwoman.post/copyright-takedown)和[数据下架](https://mailwoman.post/data-takedown)。如需私下报告安全漏洞，请遵循 [`SECURITY.md`](./SECURITY.md)。

Mailwoman 中派生自 [Pelias Parser](https://github.com/pelias/parser) 的部分继续沿用 MIT 许可证，随附的第三方数据则遵循各自对应的许可条款。完整署名清单见 [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md)。

---

## Mailwoman 开发指南

> [!NOTE]
> **本节面向在此代码库中参与 Mailwoman \_开发_的贡献者。** 如果你只想_使用_ Mailwoman，上方已发布的软件包即可满足全部需求，无需克隆仓库、构建项目或继续阅读。

Mailwoman 是一个 Yarn 4 Monorepo：包含一个主包（`mailwoman`）及构成它的多个 `@mailwoman/*` 工作区。请从 [`AGENTS.md`](./AGENTS.md) 开始了解代码库导览（工作区结构、延伸阅读与发布流水线），并在 [`docs/records/plan/`](./docs/records/plan/) 中查看设计记录。

```sh
git clone https://github.com/sister-software/mailwoman.git
cd mailwoman
yarn install
yarn compile        # tsc -b across all workspaces
yarn test           # vitest (runs from source, no precompile)
```

### 历史规则引擎

Mailwoman 最初是 [Pelias Parser](https://github.com/pelias/parser) 的 TypeScript 分支，采用基于规则的引擎：包含分词器、一组词典/模式分类器，以及用于枚举一致解的 `ExclusiveCartesianSolver`。随着神经网络序列标注器成熟并成为主解析路径，规则引擎已退役，并在 v7.0.0 中从代码树移除（包括 `@mailwoman/classifiers` 以及 `@mailwoman/core/{solver,classification}` 实现）。最后一个独立版本为已冻结的 `@mailwoman/classifiers@6.x`。已发布软件包的使用者仅运行神经网络流水线。

### 参与贡献

请 Fork 本仓库并在特性分支上向 `main` 提交 Pull Request，同时附带单元测试。关于模型开发流程（变更须通过哪些评测、如何新增训练数据子集），请参阅 [`docs/engineering/CONTRIBUTING_MODEL_WORK.mdx`](./docs/engineering/CONTRIBUTING_MODEL_WORK.mdx)。

## 致谢

本项目得益于 Pelias 社区、OpenStreetMap、Who's On First、OpenAddresses 以及广大开放地理信息生态的共同努力。详见 [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md)。
