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

# @mailwoman/sqlite

基于 Node.js 内置 `node:sqlite` 的类型化 [Kysely](https://kysely.dev/) 客户端，并配有面向只读数据库产物的原子构建与封存生命周期。

## 安装

```sh
npm install @mailwoman/sqlite
```

需要 Node.js `^24.22.3 || >=26.13.1`。

## 快速开始

```ts
import { DatabaseClient } from "@mailwoman/sqlite/client"

interface PlacesDatabase {
	places: { id: number; name: string }
}

using db = DatabaseClient.temp<PlacesDatabase>()

await db.schema
	.createTable("places")
	.addColumn("id", "integer", (col) => col.primaryKey())
	.addColumn("name", "text", (col) => col.notNull())
	.execute()

await db.insertInto("places").values({ id: 1, name: "Paris" }).execute()
const place = await db.selectFrom("places").selectAll().where("id", "=", 1).executeTakeFirst()
console.log(place?.name) // "Paris"
```

向 `new DatabaseClient<PlacesDatabase>(path)` 传入文件路径以创建持久化数据库，或使用 `DatabaseClient.temp()` 创建内存连接。

## 打开已构建的产物

使用 `openBuiltClient` 打开只读数据库产物：

```ts
import { openBuiltClient } from "@mailwoman/sqlite/sealed"

using db = await openBuiltClient<PlacesDatabase>("/data/places.db")
const places = await db.selectFrom("places").selectAll().execute()
```

`openBuiltClient` 默认以只读方式打开。向未封存的暂存文件写入时请传入 `{ write: true }`。已封存产物会以 `SealedArtifactError` 拒绝写入。由于 `Symbol.dispose` 会同步关闭连接，请始终使用 `using` 管理返回的客户端。

## 原子构建与封存

使用 `@mailwoman/sqlite/sealed/build` 中的 `buildSealedArtifact()` 构建替换数据库，避免暴露写到一半的文件：

1. 将数据行写入目标路径旁的临时暂存数据库。
2. 运行 `finish` 回调以构建索引、写入元数据并校验数据行。
3. 执行 vacuum，对预写日志（write-ahead log）执行检查点，将权限设为 `0444`，并将完成的文件原子替换到目标位置。

## 直接 SQLite 原语

除 Kysely 的类型化查询与模式构建器外，`DatabaseClient` 还暴露了用于 pragma 和虚拟表的 `exec()`、用于同步预处理语句的 `prepare()`，以及用于注册自定义 SQLite 函数的 `function()`。其他子路径还提供批量写入（`./batched`）、模式自省（`./introspection`）以及 `SQLiteLookup` 基类（`./lookup`）。

## 相关包

- [`@mailwoman/resolver-wof-sqlite`](https://www.npmjs.com/package/@mailwoman/resolver-wof-sqlite) — 基于此客户端构建的 Who's On First SQLite 查询实现
- [Mailwoman 文档](https://mailwoman.post)

## 许可证

采用 `AGPL-3.0-only OR LicenseRef-Commercial` 双重许可。商业许可免除 AGPL 源代码共享义务 — 详见 [mailwoman.post/license](https://mailwoman.post/license)。
