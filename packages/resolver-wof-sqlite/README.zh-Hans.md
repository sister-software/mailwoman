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

# @mailwoman/resolver-wof-sqlite

面向 Node.js 的高性能 SQLite [Who's On First](https://whosonfirst.org/) 地名库后端。它使用 FTS5、R*Tree 边界框和候选表解析地点查询，并提供 FST v7 地点匹配器、多边形包含判断、逆地理编码以及按键索引的地址点读取器。

## 安装

```sh
npm install @mailwoman/resolver-wof-sqlite
```

需要 Node.js 22 或更高版本以使用内置的 `node:sqlite`。

## 快速开始

```ts
import { WOFCandidateTableLookup } from "@mailwoman/resolver-wof-sqlite"

using lookup = new WOFCandidateTableLookup({
	databasePath: "/path/to/candidate.db",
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

## 地理过滤与拼写纠错

`WOFCandidateTableLookup` 通过单个 `candidate.db` 文件解析行政区划、外文地名、邮政城市别名与邮编，支持 `candidate_del1` 拼写纠错以及可选的 `near` 与 `bbox` 过滤。

```ts
const near = await lookup.findPlace({
	text: "Springfield",
	placetype: "locality",
	near: { lat: 39.78, lon: -89.65, maxDistanceKm: 200 },
})
```

## 为逆地理编码构建 `place_bbox` 索引

上游 Who's On First SQLite 发行包不包含 `place_bbox` R*Tree 索引。`mailwoman gazetteer build admin` 会自动创建这些索引，也可以通过代码构建：

```ts
import { buildPlaceSearchFTS } from "@mailwoman/resolver-wof-sqlite/fts"
import { DatabaseClient } from "@mailwoman/sqlite/client"

using db = new DatabaseClient("/path/to/admin-global-priority.db")
const { created, indexedRows } = buildPlaceSearchFTS(db)
```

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

每个 `WOFCandidateTableLookup` 实例拥有一条串行化的 `node:sqlite` 连接。对于并发服务端，请为每个 Worker 或连接池槽位创建一个实例。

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
