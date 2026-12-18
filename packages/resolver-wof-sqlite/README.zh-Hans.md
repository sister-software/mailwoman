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

# @mailwoman/resolver-wof-sqlite

面向 Node.js 的高性能 SQLite [Who's On First](https://whosonfirst.org/) 地名库后端。它使用 FTS5、R*Tree 边界框和候选表解析地点查询，并提供 FST v7 地点匹配器、多边形包含判断、逆地理编码以及按键索引的地址点读取器。

## 安装

```sh
npm install @mailwoman/resolver-wof-sqlite
```

需要 Node.js 22 或更高版本以使用内置的 `node:sqlite`。

## 快速开始

```ts
import { WOFSQLitePlaceLookup } from "@mailwoman/resolver-wof-sqlite"

using lookup = new WOFSQLitePlaceLookup({
	databasePath: "/path/to/whosonfirst-data-admin-us-latest.db",
	buildFTS: true,
})

const candidates = await lookup.findPlace({
	text: "Springfield",
	placetype: "locality",
	country: "US",
})

for (const place of candidates) {
	console.log(place.id, place.name, place.lat, place.lon, place.score)
}
```

## 多数据库路由与地理过滤

传入数据库路径数组即可在单个连接上挂载行政区划与邮编数据库。查询会根据推导出的 schema 名称（`admin_*`、`postalcode_*`）按地点类型自动路由，也可以显式指定 `schemaName` 与 `placetypes` 条目。

```ts
using lookup = new WOFSQLitePlaceLookup({
	databasePath: ["/data/whosonfirst-data-admin-us-latest.db", "/data/whosonfirst-data-postalcode-us-latest.db"],
})

const near = await lookup.findPlace({
	text: "Springfield",
	placetype: "locality",
	near: { lat: 39.78, lon: -89.65, maxDistanceKm: 200 },
})
```

使用 `near` 按距离加权并设置可选半径上限来筛选结果，或传入 `bbox` 进行 R*Tree 边界框相交查询。普通查询词元按短语匹配，末尾带 `*` 则执行 FTS5 前缀搜索（例如 `"902*"`）。

## 构建 FTS5 索引

上游 Who's On First SQLite 发行包不包含 FTS5 索引。可使用 `mailwoman gazetteer build fts <path>` 或通过代码一次性构建 `place_search` 与 `place_bbox`：

```ts
import { DatabaseSync } from "node:sqlite"

import { buildPlaceSearchFTS } from "@mailwoman/resolver-wof-sqlite/fts"

using db = new DatabaseSync("/path/to/wof.db")
const { created, indexedRows } = buildPlaceSearchFTS(db)
```

`WOFSQLitePlaceLookup` 会在构造时检查每个包含 `spr` 表的数据库是否也具备 `place_search` 表和可路由的 schema 名称，提前报错而不是静默返回空结果。

## 更多功能

| 导出 / 子路径                                              | 作用                                                   |
| ---------------------------------------------------------- | ------------------------------------------------------ |
| `WOFCandidateTableLookup`                                  | 基于预构建候选表的单次探测查询                         |
| `WOFReverseGeocoder`                                       | 点在多边形内与边界框逆地理编码                         |
| `WOFPolygonStore` (`./polygon-store`)                      | 带缓存的 GeoJSON 多边形几何查询与 `containsPoint`      |
| `placesIntersecting` (`./extent`)                          | 边界框与多边形范围相交查询及覆盖占比                   |
| `resolvePlacePopulations` (`./population`)                 | 带年份来源信息的规范人口查询                           |
| `@mailwoman/resolver-wof-sqlite/fst`                       | 用于离线自动补全和解码器先验的 FST v7 读取器与序列化器 |
| `@mailwoman/resolver-wof-sqlite/address/keys/point-lookup` | 跨 Node、浏览器和 Worker 共享的异步按键地址点读取器    |

每个 `WOFSQLitePlaceLookup` 实例拥有一条串行化的 `node:sqlite` 连接。对于并发服务端，请为每个 Worker 或连接池槽位创建一个实例。

## 数据署名

Who's On First 数据采用 [CC-BY 4.0](https://creativecommons.org/licenses/by/4.0/) 许可。展示 Who's On First 解析结果的应用必须包含如下署名：

> 地点数据来自 [Who's On First](https://whosonfirst.org/) © Mapzen 及贡献者，CC-BY 4.0。

## 相关包

- [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver) — 树级排序与一致性引擎
- [`@mailwoman/resolver-wof-wasm`](https://www.npmjs.com/package/@mailwoman/resolver-wof-wasm) — 浏览器端 WebAssembly 对应实现
- [`@mailwoman/sqlite`](https://www.npmjs.com/package/@mailwoman/sqlite) — 带类型检查的 Kysely SQLite 客户端
- [Mailwoman 文档](https://mailwoman.post)

## 许可证

采用 `AGPL-3.0-only OR LicenseRef-Commercial` 双重许可。商业许可免除 AGPL 的源码共享义务 — 详见 [mailwoman.post/license](https://mailwoman.post/license)。Who's On First 数据另行采用 CC-BY 4.0 许可。
