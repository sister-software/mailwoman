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

# @mailwoman/resolver-wof-sqlite

面向 Node.js 的高速 SQLite [Who's On First](https://whosonfirst.org/) 地名庫後端。它透過 FTS5、R*Tree 邊界框與候選表解析地點查詢，並包含 FST v7 地點比對器、多邊形包含判斷、逆向地理編碼以及按鍵索引的地址點讀取器。

## 安裝

```sh
npm install @mailwoman/resolver-wof-sqlite
```

需要 Node.js 22 或更新版本以使用內建的 `node:sqlite`。

## 快速開始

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

## 地理篩選與拼字容錯

`WOFCandidateTableLookup` 透過單一 `candidate.db` 檔案解析行政區劃、外文地名、郵政城市別名與郵遞區號，支援 `candidate_del1` 拼字容錯及選用的 `near` 與 `bbox` 篩選。

```ts
const near = await lookup.findPlace({
	text: "Springfield",
	placetype: "locality",
	near: { lat: 39.78, lon: -89.65, maxDistanceKm: 200 },
})
```

## 為逆向地理編碼建置 `place_bbox` 索引

上游 Who's On First SQLite 發行版本不含 `place_bbox` R*Tree 索引。`mailwoman gazetteer build admin` 會自動建立這些索引，亦可透過程式碼建置：

```ts
import { buildPlaceSearchFTS } from "@mailwoman/resolver-wof-sqlite/fts"
import { DatabaseClient } from "@mailwoman/sqlite/client"

using db = new DatabaseClient("/path/to/admin-global-priority.db")
const { created, indexedRows } = buildPlaceSearchFTS(db)
```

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

每個 `WOFCandidateTableLookup` 皆擁有一條序列化的 `node:sqlite` 連線。在並行伺服器中，請為每個 Worker 或連線池插槽建立一個實例。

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
