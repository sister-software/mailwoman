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

# @mailwoman/zoning

在任意坐标处查询爱尔兰地方政府已采纳的分区规划方案。本软件包提供基于 H3 索引的 SQLite 读取器和 `zoning-ireland.db` 的本地构建管线，返回各地方政府原样的法定分区代码、国家级 Generalised Zoning Type 映射表、规划元数据及有效期窗口。

## 安装

```sh
npm install @mailwoman/zoning
```

需要 Node.js `^24.22.3 || >=26.13.1`。

## 快速开始

```ts
import { ZoningLookup } from "@mailwoman/zoning"

using lookup = new ZoningLookup({
	databasePath: "/path/to/zoning-ireland.db",
})

const reading = lookup.lookup(53.3498, -6.2603)

if (reading.kind === "designated") {
	for (const zone of reading.designations) {
		console.log(zone.jurisdiction.name, zone.localCode, zone.crosswalk?.code, zone.plan.validTo)
	}
}
```

## 功能特性

- **仅基于存在性的读取结果（`designated` 与 `unknown`）：** 当一个或多个已采纳规划多边形包含该点时返回 `designated`，否则返回 `unknown`。缺失多边形从不断言该土地未分区；只有显式标为未分区的多边形才会设置 `unzoned: true`。
- **原样地方代码及逐多边形映射：** 保留每个地方政府的法定 `localCode` 以及国家级通用 `IE-GZT` 代码（`crosswalk`），因为同一个地方代码在不同多边形上可能对应多种通用类型。
- **完整的规划元数据与重叠区域：** 当 Local Area Plan 与 Development Plan 重叠时返回全部重叠多边形，并附带 `plan.level`（`DP`、`LAP`、`SDZ`）、`validFrom`、`validTo` 和 `currentPlan`。
- **覆盖爱尔兰全境：** 覆盖爱尔兰共和国 31 个地方政府中来自国家级 MyPlan.ie 导出数据的 30 个地方政府（已发布的导出数据中不包含 Donegal County Council）。

## 构建数据库

使用 [`mailwoman`](https://www.npmjs.com/package/mailwoman) CLI 在本地构建并验证 `zoning-ireland.db`：

```sh
# Build the national layer from the published MyPlan.ie export
mailwoman gazetteer build zoning

# Verify against the Department's live feature service
mailwoman gazetteer build zoning --verify
```

## 数据许可与归属

本 npm 软件包仅分发代码。构建生成的 `zoning-ireland.db` 数据库**仅限本地构建**（`tier: build-local`，`license: NOASSERTION`）且不予再分发，因为 MyPlan.ie 与 `data.gov.ie` 发布的声明援引了第三方版权（`© Tailte Éireann. All rights reserved. License No. 2023/OSi_NMA_073`）。

爱尔兰住房、地方政府与遗产部（Department of Housing, Local Government and Heritage）声明，Generalised Zoning Types 数据不构成地方法定分区的法律定义。请始终直接向相关地方政府核实具有约束力的分区范围。

## 许可证

采用 `AGPL-3.0-only OR LicenseRef-Commercial` 双重许可。商业许可免除 AGPL 的源码共享义务——详见 [mailwoman.post/license](https://mailwoman.post/license)。
