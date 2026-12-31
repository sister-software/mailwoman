<p align="center">
  <a href="./README.md"><img src="docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="docs/static/img/badges/lang-zh-Hans-active.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/static/img/mailwoman-seal-magenta.svg">
    <img src="docs/static/img/mailwoman-seal-navy.svg" alt="" width="96" height="96">
  </picture>
</p>

<h1 align="center">Mailwoman</h1>

<p align="center"><strong>离线解析、地理编码与匹配地址——全流程本地运行。</strong></p>

<p align="center">
  <a href="https://www.npmjs.com/package/mailwoman"><img alt="npm version" src="https://img.shields.io/npm/v/mailwoman?color=ff00b0&label=npm"></a>
  <a href="https://github.com/sister-software/mailwoman/actions/workflows/test.yml"><img alt="Tests" src="https://img.shields.io/github/actions/workflow/status/sister-software/mailwoman/test.yml?branch=main&label=tests"></a>
  <a href="https://www.bestpractices.dev/projects/13577"><img alt="OpenSSF Best Practices" src="https://www.bestpractices.dev/projects/13577/badge"></a>
  <img alt="license" src="https://img.shields.io/npm/l/mailwoman?color=663399">
  <img alt="node version" src="https://img.shields.io/node/v/mailwoman?color=339933">
</p>

<p align="center">
  <a href="https://mailwoman.post/demo"><strong>在线演示</strong></a> ·
  <a href="https://mailwoman.post/developers">开发者</a> ·
  <a href="https://mailwoman.post/start">快速上手</a> ·
  <a href="https://mailwoman.post/pricing">定价</a>
</p>

<p align="center">
  <img src="docs/static/img/readme-terminal.svg" alt="终端会话示例：npx mailwoman parse 将自由文本地址解析为结构化 JSON 组件" width="760">
</p>

Mailwoman 是一个面向多语言地址解析、地理编码与记录匹配的离线地址智能平台。它可将非结构化的国际地址拆分为结构化字段（门牌号、单元、街道、城市、省/州、邮政编码、国家/地区），在国家或私有地址名录支持的情况下将坐标解析至建筑屋顶与入口级别，并在您自己的基础设施内完成重复地址记录匹配——无需按次付费，也不依赖任何第三方 API。

单个 npm 包即内置 ~22 MiB 的量化全球模型，覆盖拉丁文与中日韩（CJK）文字下的 215+ 个国家与地区。它可在 Node.js、隔离容器及浏览器（通过 ~122 KiB 的 Rust WebAssembly SIMD 内核加载 ~22 MiB 模型）中本地运行，并基于本地 SQLite 数据图层在 < 1 GB RAM 内提供全球地理编码——无需运维 128 GB 搜索集群，也无需安装数 GB 的 libpostal。

```sh
npx mailwoman parse "1600 Amphitheatre Parkway, Mountain View, CA 94043"
```

## 为您的团队打造

- **物流与运营管理者：** 在路线规划启动前降低派送失败率。从杂乱的运单地址中准确分离商户名称、公寓单元与配送备注，在派单前标记邮政信箱与低精度回退结果，在本地挂载私有场站与网点数据表并对每日运单执行地理编码，零按站点费用。
- **企业高管与安全负责人：** 用单一的企业级固定费率许可，替代不可预测的按查询计费账单、30 天坐标删除条款与外部客户数据处理方。将增强后的坐标永久保存在您自己的数据仓库中，实现客户数据零外传。
- **公共服务机构：** 在离线环境下审计市级与国家级地址名录，发布增量变更数据流，在隔离网络内提供标准 OGC GIS 端点，并自动生成数据集许可合规文档，全程无需将公民记录发送至外部云端。
- **处理地址数据的开发者：** 在 Node.js、Cloudflare Workers 或浏览器中部署一套轻量级技术栈（~22 MiB 模型与 < 1 GB RAM SQLite 数据图层），在本地完成重复记录匹配，或将现有的 Nominatim、Photon 与 libpostal 客户端直接指向即插即用的本地 HTTP 服务。

## 安装

```sh npm2yarn
npm install mailwoman
```

此命令会安装 CLI 工具、神经网络运行时以及覆盖拉丁文与 CJK 文字的 ~22 MiB 全球模型。如需坐标解析，请添加 `@mailwoman/resolver-wof-sqlite`，并使用 `mailwoman data pull` 拉取本地地理数据图层。

> [!IMPORTANT]
> 需要 Node.js `^24.24 || >=26.15.1`。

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

关于库接口与 CLI 的详细用法，请参阅 [`mailwoman` 包的 README](./packages/mailwoman/README.zh-Hans.md)。[首次解析指南](https://mailwoman.post/start)展示了完整的实际调用示例，[库参考文档](https://mailwoman.post/reference/library)列出了所有已发布的公开接口。

## 即插即用服务

如果您已有一套地理编码技术栈，以下三个 HTTP 服务原生兼容现有客户端使用的通信协议，无需 PostgreSQL、Elasticsearch 或 `osm2pgsql` 数据导入：

| 包名                                           | 兼容协议                                        | 启动命令                         |
| ---------------------------------------------- | ----------------------------------------------- | -------------------------------- |
| [`@mailwoman/nominatim`](./packages/nominatim) | Nominatim — `/search`、`/reverse`、`/status`    | `npx @mailwoman/nominatim serve` |
| [`@mailwoman/photon`](./packages/photon)       | Photon 自动补全 — `/api`、`/reverse`（GeoJSON） | `npx @mailwoman/photon serve`    |
| [`@mailwoman/libpostal`](./packages/libpostal) | libpostal — `/parse`、`/expand`（无需地名录）   | `npx @mailwoman/libpostal serve` |

将 geopy 的 `Nominatim(domain="localhost:8080")` 指向第一个服务，即可无缝继续使用正向与反向地理编码。API 会返回 OpenCage 风格的 `annotations` 区块，包含 IANA 时区、UN/LOCODE、欧盟 NUTS 编码、坐标格式、日出日落时间及货币信息，由 [`@mailwoman/annotations`](./packages/annotations) 负责组装。同时还提供托管的 Photon 兼容端点供在线体验：

```sh
curl "https://photon.mailwoman.post/api?q=berlin&limit=3"
```

三个服务的 OpenAPI 3.1 规范随各自软件包一同发布，也可访问 [mailwoman.post/openapi](https://mailwoman.post/openapi/photon.json) 查阅。

## 方案对比

下表比较各系统运行所需的资源与能力，不涉及准确率对比。Mailwoman 最初派生自 Pelias Parser，并为另外三种系统提供协议兼容的即插即用替代服务。

|                          | Mailwoman                          | libpostal        | Nominatim             | Photon                        |
| ------------------------ | ---------------------------------- | ---------------- | --------------------- | ----------------------------- |
| 资源占用                 | ~22 MiB 模型 + SQLite 地名录       | 数 GB 数据文件   | PostgreSQL + 全球导入 | Elasticsearch/OpenSearch 索引 |
| 浏览器运行               | 支持（WASM）                       | 不支持           | 不支持                | 不支持                        |
| 解析 → 标注组件          | 支持，附带节点得分（可选等渗校准） | 支持             | —                     | —                             |
| 正向 + 反向地理编码      | 支持（Who's On First 地名录）      | 不支持（仅解析） | 支持                  | 支持                          |
| 自动补全 / 输入联想      | 支持（兼容 Photon API）            | 不支持           | 不支持                | 支持                          |
| 扩展注释（时区、货币等） | 支持，OpenCage 风格区块            | 不支持           | 不支持                | 不支持                        |

## 工作原理

整个解析流程拆分为两部分：

- **模型负责学习地址语法。** 一个确定性的 2260 万参数字节词干 Transformer（~22 MiB int8）在 49 标签邮政体系上执行 BIO 词元分类，精准标注街道、单元、城市与邮政编码，杜绝生成式幻觉。
- **地名录负责提供地理知识。** 带有溯源记录的 Who's On First SQLite 数据库将解析后的组件匹配到真实世界的地点与坐标。

推理时，地名录知识以*软输入特征*（锚点）的形式输入模型：这些特征为模型决策提供参考，而不会硬性覆盖模型输出。如果您熟悉大语言模型领域的 RAG，可以将其理解为面向词元分类的 RAG。每个解析出的组件都会记录神经网络解码器给出的原始标签得分，并可通过可选的等渗校准表（`createCalibrator`）针对匹配版本的模型将原始得分映射为实测标签频率。默认 Node.js 解析器不应用校准表（请参阅[置信度评分能说明什么](https://mailwoman.post/explanation/confidence-and-limits)）。

欲了解更完整的原理说明，请阅读 [什么是 Mailwoman](https://mailwoman.post/product)。

## 地区覆盖

统一的全球字节词干模型在单个 49 标签输出头中同时处理拉丁文与 CJK 文字。支持目标声明于 [`packages/codex/lib/support/targets.json`](./packages/codex/lib/support/targets.json)，表中列出的每个国家与文字体系均经过回归测试用例与发布核验：

| 支持深度             | 国家/地区（输入文字）                                                                  | 评测依据                                                                   |
| -------------------- | -------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| **地址点级**         | US（`en-Latn`）、FR（`fr-Latn`）、NO（`nb-Latn`）                                      | 全流程回归测试用例、国家级地址点名录与留出集发布标准（`v25`/`v26`）        |
| **街道级**           | CA（`en-Latn`）、IN（`en-Latn`）、BR（`pt-Latn`）、MX（`es-Latn`）、ZA（`en-Latn`）    | 街道级回归测试用例与留出集分国评测标准                                     |
| **城市/城镇级**      | GB、NZ、DE、ES、IT、AT、AU、BE、CH、NL、PL、PT、SE、UY（拉丁文），以及 US（`ja-Jpan`） | 城市级回归测试用例、分国坐标评测面板与留出集发布标准                       |
| **邮政编码级 / CJK** | JP（`ja-Jpan`），以及面向 KR 与 TW 的统一字节词干解析与坐标评测面板                    | 日本邮政编码级回归测试用例，以及覆盖 JP、KR 与 TW 的 20,000 行坐标评测面板 |

[浏览器在线演示](https://mailwoman.post/demo)运行相同的全球模型。各国详细评测指标与覆盖详情请参阅[范围说明](./docs/articles/reference/support.mdx)与[评测报告](./docs/records/evals/)。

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

## 记录匹配、数据增强与生态包

`mailwoman` 是 `@mailwoman/*` 地址智能工具集的主入口。其他扩展包涵盖记录匹配、地址格式化、地理信息增强与智能体工具：

| 包名                                                           | 功能说明                                                                     |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| [`@mailwoman/match`](./packages/match)                         | 地理编码优先的记录匹配器：分块 → 打分 → 聚类（Fellegi-Sunter 模型）          |
| [`@mailwoman/entity-resolution`](./packages/entity-resolution) | 将杂乱的地址记录解析为带地理编码的实体，支持导出 GeoJSON                     |
| [`@mailwoman/address-id`](./packages/address-id)               | 用于表关联与去重的稳定地址主键（`<state>.<H3-cell>.<hash>`）                 |
| [`@mailwoman/annotations`](./packages/annotations)             | 驱动即插即用服务的 OpenCage 风格注释组装器                                   |
| [`@mailwoman/timezone-lookup`](./packages/timezone-lookup)     | 坐标 → IANA 时区（基于 `node:sqlite` 的点在多边形内判定）                    |
| [`@mailwoman/un-locode-lookup`](./packages/un-locode-lookup)   | 地点 → UN/LOCODE 国际贸易地点代码                                            |
| [`@mailwoman/nuts-lookup`](./packages/nuts-lookup)             | 欧盟坐标 → NUTS 统计区域代码                                                 |
| [`@mailwoman/codex`](./packages/codex)                         | 邮政地址格式化工具（组件 → 按国家规范排版）及其底层参考数据                  |
| [`@mailwoman/mcp`](./packages/mcp)                             | 通过 stdio 向智能体暴露解析、地理编码、POI 搜索与 OverpassQL 导出的 MCP 服务 |
| [`@mailwoman/poi-taxonomy`](./packages/poi-taxonomy)           | 支撑 POI 查询识别的类别词典：Overture 分类快照与同义词表                     |

## 许可证

Mailwoman 采用双重许可模式：

- **[AGPL-3.0-only](https://www.gnu.org/licenses/AGPL-3.0.html)**（开源用途）。您可以自由使用、修改和再分发本软件，但必须公开您的修改；若通过网络提供服务，亦须开放源代码。
- **商业许可证**（闭源或商业用途），可免除 AGPL 的源码共享义务。请联系 `hello@sister.software`。

版本更新日志发布于 [GitHub Releases 页面](https://github.com/sister-software/mailwoman/releases)。欧盟官方源码镜像托管在 [openCode](https://gitlab.opencode.de/sister-software/mailwoman)，预训练模型权重发布于 [Hugging Face](https://huggingface.co/sister-software)。Mailwoman 同时收录于 [Interoperable Europe 开源软件目录](https://interoperable-europe.ec.europa.eu/eu-oss-catalogue/solutions/mailwoman)，并在 [OpenStreetMap Wiki](https://wiki.openstreetmap.org/wiki/Mailwoman) 上设有文档条目。

[隐私政策](https://mailwoman.post/privacy)说明了我们收集与不收集的数据范围。资助方与赞助方可以查阅机器可读的 [funding.json](https://mailwoman.post/funding.json)。关于治理规则与下架流程，请参阅[社区准则](https://mailwoman.post/community-guidelines)、[数据提取准则](https://mailwoman.post/data-extraction-guidelines)、[版权下架申请](https://mailwoman.post/copyright-takedown)和[数据删除申请](https://mailwoman.post/data-takedown)。如需私下报告安全漏洞，请遵循 [`SECURITY.md`](./SECURITY.md)。

Mailwoman 中派生自 [Pelias Parser](https://github.com/pelias/parser) 的部分继续沿用 MIT 许可证，随附的第三方数据则遵循各自对应的许可条款。完整署名清单见 [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md)。

---

## Mailwoman 开发指南

> [!NOTE]
> **本节面向在此代码库中参与 Mailwoman 开发的贡献者。** 如果您只需使用 Mailwoman，上方已发布的软件包即可满足全部需求，无需克隆仓库、构建项目或继续阅读。

Mailwoman 是一个 Yarn 4 Monorepo：包含一个主包（`mailwoman`）及构成它的多个 `@mailwoman/*` 工作区。请从 [`CONTRIBUTING.md`](./CONTRIBUTING.md) 开始了解代码库导览（工作区结构、延伸阅读与发布流水线），并在 [`docs/articles/`](./docs/articles/) 中查看设计记录。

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
