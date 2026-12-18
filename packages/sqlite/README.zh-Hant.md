<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-active.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/sqlite

建立於 Node.js 內建 `node:sqlite` 之上的具型別 [Kysely](https://kysely.dev/) 用戶端，並搭配適用於唯讀資料庫成品的不可分割建置與封存生命週期。

## 安裝

```sh
npm install @mailwoman/sqlite
```

需要 Node.js `^24.22.3 || >=26.13.1`。

## 快速開始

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

將檔案路徑傳入 `new DatabaseClient<PlacesDatabase>(path)` 以建立永續資料庫，或使用 `DatabaseClient.temp()` 建立記憶體內連線。

## 開啟已建置的成品

使用 `openBuiltClient` 開啟唯讀資料庫成品：

```ts
import { openBuiltClient } from "@mailwoman/sqlite/sealed"

using db = await openBuiltClient<PlacesDatabase>("/data/places.db")
const places = await db.selectFrom("places").selectAll().execute()
```

`openBuiltClient` 預設以唯讀模式開啟。寫入尚未封存的暫存檔案時請傳入 `{ write: true }`。已封存的成品會拋出 `SealedArtifactError` 拒絕寫入。由於 `Symbol.dispose` 會同步關閉連線，請務必使用 `using` 管理回傳的用戶端。

## 不可分割地建置與封存

使用 `@mailwoman/sqlite/sealed/build` 中的 `buildSealedArtifact()` 建置替代資料庫，避免暴露寫入到一半的檔案：

1. 將資料列匯入目標路徑旁的暫時暫存資料庫。
2. 執行 `finish` 回呼以建立索引、寫入中繼資料並驗證資料列。
3. 執行 vacuum、對預寫日誌（write-ahead log）執行檢查點、將權限設為 `0444`，並將完成的檔案替換到位。

## 直接 SQLite 原語

除了 Kysely 的具型別查詢與結構描述建構器之外，`DatabaseClient` 還提供用於 pragma 與虛擬資料表的 `exec()`、用於同步預備陳述式的 `prepare()`，以及用於註冊自訂 SQLite 函式的 `function()`。其他子路徑另提供批次寫入（`./batched`）、結構描述內省（`./introspection`）與 `SQLiteLookup` 基底類別（`./lookup`）。

## 相關套件

- [`@mailwoman/resolver-wof-sqlite`](https://www.npmjs.com/package/@mailwoman/resolver-wof-sqlite) — 建立於此用戶端之上的 Who's On First SQLite 查詢實作
- [Mailwoman 文件](https://mailwoman.post)

## 授權條款

採用 `AGPL-3.0-only OR LicenseRef-Commercial` 雙重授權。商業授權可免除 AGPL 的原始碼分享義務 — 請參閱 [mailwoman.post/license](https://mailwoman.post/license)。
