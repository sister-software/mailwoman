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
