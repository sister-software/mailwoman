<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-1d40bc?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/resolver-wof-sqlite

面向 Node.js 的高速 SQLite [Who's On First](https://whosonfirst.org/) 地名庫後端。它透過 FTS5、R*Tree 邊界框與候選表解析地點查詢，並包含 FST v7 地點比對器、多邊形包含判斷、逆向地理編碼以及按鍵索引的地址點讀取器。

## 安裝

```sh
npm install @mailwoman/resolver-wof-sqlite
```

需要 Node.js 22 或更新版本以使用內建的 `node:sqlite`。

## 快速開始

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

## 多資料庫路由與地理篩選

傳入資料庫路徑陣列即可在單一連線中掛載行政區劃與郵遞區號資料庫。查詢會依據推導出的 schema 名稱（`admin_*`、`postalcode_*`）按地點類型自動路由，也可以明確指定 `schemaName` 與 `placetypes` 項目。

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

使用 `near` 進行距離加權與選用的半徑上限篩選，或傳入 `bbox` 執行 R*Tree 邊界框交集查詢。一般查詢語彙會比對片語，結尾加上 `*` 則會執行 FTS5 前綴搜尋（例如 `"902*"`）。

## 建置 FTS5 索引

上游 Who's On First SQLite 發行版本不含 FTS5 索引。請使用 `mailwoman gazetteer build fts <path>` 或透過程式碼一次性建置 `place_search` 與 `place_bbox`：

```ts
import { DatabaseSync } from "node:sqlite"

import { buildPlaceSearchFTS } from "@mailwoman/resolver-wof-sqlite/fts"

using db = new DatabaseSync("/path/to/wof.db")
const { created, indexedRows } = buildPlaceSearchFTS(db)
```

`WOFSQLitePlaceLookup` 會在建構時檢查每個包含 `spr` 資料表的資料庫是否也具備 `place_search` 資料表與可路由的 schema 名稱，提早失敗而非默默回傳空結果。

## 更多功能

| 匯出 / 子路徑                                              | 角色                                                   |
| ---------------------------------------------------------- | ------------------------------------------------------ |
| `WOFCandidateTableLookup`                                  | 針對預建候選表的單次探測查詢                           |
| `WOFReverseGeocoder`                                       | 點在多邊形內與邊界框逆向地理編碼                       |
| `WOFPolygonStore` (`./polygon-store`)                      | 快取的 GeoJSON 多邊形幾何查詢與 `containsPoint`        |
| `placesIntersecting` (`./extent`)                          | 邊界框與多邊形範圍交集查詢與涵蓋比例                   |
| `resolvePlacePopulations` (`./population`)                 | 附帶年份來源資訊的標準人口查詢                         |
| `@mailwoman/resolver-wof-sqlite/fst`                       | 用於離線自動補全與解碼器先驗的 FST v7 讀取器與序列化器 |
| `@mailwoman/resolver-wof-sqlite/address/keys/point-lookup` | 跨 Node、瀏覽器與 Worker 共用的非同步按鍵地址點讀取器  |

每個 `WOFSQLitePlaceLookup` 皆擁有一條序列化的 `node:sqlite` 連線。在並行伺服器中，請為每個 Worker 或連線池插槽建立一個實例。

## 資料出處標示

Who's On First 資料採用 [CC-BY 4.0](https://creativecommons.org/licenses/by/4.0/) 授權。顯示 Who's On First 解析結果的應用程式必須包含如下標示：

> 地點資料來源為 [Who's On First](https://whosonfirst.org/) © Mapzen 與貢獻者，CC-BY 4.0。

## 相關套件

- [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver) — 樹層級排序與一致性引擎
- [`@mailwoman/resolver-wof-wasm`](https://www.npmjs.com/package/@mailwoman/resolver-wof-wasm) — 瀏覽器端 WebAssembly 對應實作
- [`@mailwoman/sqlite`](https://www.npmjs.com/package/@mailwoman/sqlite) — 具型別檢查的 Kysely SQLite 用戶端
- [Mailwoman 文件](https://mailwoman.post)

## 授權條款

採用 `AGPL-3.0-only OR LicenseRef-Commercial` 雙重授權。商業授權可免除 AGPL 的原始碼公開義務 — 詳見 [mailwoman.post/license](https://mailwoman.post/license)。Who's On First 資料另行採用 CC-BY 4.0 授權。
