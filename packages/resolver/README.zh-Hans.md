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

# @mailwoman/resolver

将解析后的 `AddressTree` 片段解析为真实地点、坐标和行政隶属层级。`@mailwoman/resolver` 负责候选地点排序、地理一致性检查和精确度排序，同时不依赖任何特定的数据库或传输协议。

## 安装

```sh
npm install @mailwoman/resolver
```

## 快速开始

将 `createWOFResolver` 与任意 `ResolverBackend` 搭配使用，例如 Node 中的 [`@mailwoman/resolver-wof-sqlite`](https://www.npmjs.com/package/@mailwoman/resolver-wof-sqlite) 或浏览器中的 [`@mailwoman/resolver-wof-wasm`](https://www.npmjs.com/package/@mailwoman/resolver-wof-wasm)：

```ts
import { createWOFResolver } from "@mailwoman/resolver"
import { WOFSQLitePlaceLookup } from "@mailwoman/resolver-wof-sqlite"

using backend = new WOFSQLitePlaceLookup({ databasePath: "/path/to/admin.db" })
const resolver = createWOFResolver(backend)

const resolved = await resolver.resolveTree(tree)
```

`resolveTree` 返回一个新的 `AddressTree`，其中匹配成功的节点包含 `lat`、`lon`、带数据源前缀的 `placeID`（如 `wof:85940195`）以及解析器元数据。未匹配的片段保持不变。

## 与后端无关的设计

`createWOFResolver` 接受任何满足 `@mailwoman/core/resolver` 中 `ResolverBackend` 接口的对象。当本地地名库不可用时，可使用 `@mailwoman/resolver` 中的 `RemoteResolver` 通过 HTTP 委托完成地址树解析。

所有后端都遵循两条不变式：

- **缺失的坐标保持缺失。** 未定位的地名库记录（`0, 0`）绝不会写入 `lat` 或 `lon`，因此 `node.lat != null` 始终表示真实位置。
- **未解析的片段保持未解析。** 解析器绝不会凭空构造质心，也不会丢弃查询失败的已解析片段。

## 一致性与排序

按片段独立解析会在同名地点之间产生地理冲突。解析器会执行覆盖整棵树的遍历以保持结果一致：

| 子路径                                           | 作用                                                              |
| ------------------------------------------------ | ----------------------------------------------------------------- |
| `@mailwoman/resolver/resolve`                    | `createWOFResolver` 的自顶向下树遍历                              |
| `@mailwoman/resolver/admin/winner`               | 用于选择最优地点的 `adminLadderForNodes` 与 `resolvedSpecificity` |
| `@mailwoman/resolver/admin/containment`          | 按行政包含关系对候选地点分组                                      |
| `@mailwoman/resolver/postcode/country-coherence` | 校验邮编格式是否与推断出的国家一致                                |
| `@mailwoman/resolver/postcode/shape-coherence`   | 依据国家语法排除不合理的邮编片段                                  |
| `@mailwoman/resolver/span-rescore`               | 利用已解析的相邻节点作为歧义片段的佐证                            |
| `@mailwoman/resolver/street/evidence`            | 基于街道级匹配对城镇/地区进行排序                                 |
| `@mailwoman/resolver/plausibility`               | 检测落在预期国家之外的已解析坐标                                  |
| `@mailwoman/resolver/remote-resolver`            | `RemoteResolver` HTTP 客户端                                      |

邮编精确度会适配各国的邮政体系：单元级邮编（例如英国单元邮编、荷兰 PC6 和加拿大城市 LDU）以及精细的德国邮编排序高于城镇/地区，而粒度更粗的区域邮编排在其下。

## 相关包

- [`@mailwoman/resolver-wof-sqlite`](https://www.npmjs.com/package/@mailwoman/resolver-wof-sqlite) — 面向 Node.js 的 SQLite Who's On First 后端
- [`@mailwoman/resolver-wof-wasm`](https://www.npmjs.com/package/@mailwoman/resolver-wof-wasm) — 基于 WebAssembly 与 HTTP 范围请求的浏览器 Who's On First 后端
- [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core) — `AddressTree` 与 `ResolverBackend` 类型
- [Mailwoman 文档](https://mailwoman.post)

## 许可证

采用 `AGPL-3.0-only OR LicenseRef-Commercial` 双重许可。商业许可免除 AGPL 的源码共享义务 — 详见 [mailwoman.post/license](https://mailwoman.post/license)。
