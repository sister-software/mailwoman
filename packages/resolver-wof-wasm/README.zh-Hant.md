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

# @mailwoman/resolver-wof-wasm

由 [`@sqlite.org/sqlite-wasm`](https://www.npmjs.com/package/@sqlite.org/sqlite-wasm) 驅動的瀏覽器端 Who's On First 地點解析器。可透過多工 HTTP 位元組範圍請求直接從瀏覽器查詢託管的數 GB 級 SQLite 資料庫，或在記憶體中開啟較小的資料庫。

## 安裝

```sh
npm install @mailwoman/resolver-wof-wasm @sqlite.org/sqlite-wasm
```

## 快速開始

使用 `openRangeDatabase` 透過 HTTP `Range` 請求開啟託管候選資料庫，並透過 `WOFCandidateTableLookup` 查詢：

```ts
import { openRangeDatabase } from "@mailwoman/resolver-wof-wasm/httpvfs/database"
import { WOFCandidateTableLookup } from "@mailwoman/resolver-wof-wasm/httpvfs/resolver"

const database = await openRangeDatabase("https://example.com/candidate.db", "/sqlite")
const lookup = new WOFCandidateTableLookup(database)

const matches = await lookup.findPlace({
	text: "Springfield",
	placetype: "locality",
	country: "US",
	limit: 5,
})

lookup.close()
```

`openRangeDatabase` 的第二個引數是同源目錄，包含已部署的 SQLite 執行階段檔案（`range-worker.js`、`fetch-helper.js` 與 `@sqlite.org/sqlite-wasm`）。請於建置期間呼叫 `@mailwoman/resolver-wof-wasm/host-assets` 中的 `stageSQLiteRuntimeAssets`，將這些檔案複製至定位。資料庫主機必須以 `206 Partial Content` 和 `Content-Range` 回應 `Range` 請求。

## 載入策略

- **位元組範圍讀取（`openRangeDatabase`）：** 針對每個已部署的執行階段 URL，透過單一共用 Web Worker 多工處理已開啟的資料庫，並由以 64 KiB 分塊的 64 MiB LRU 區塊快取提供支援。當跨來源隔離（`COOP` 與 `COEP`）啟用時，巢狀 fetch 輔助工具會透過 `SharedArrayBuffer` 非同步串流傳輸範圍讀取。關閉最後一個控制代碼後，共用 Worker 會終止並釋放其 WebAssembly 堆積記憶體。
- **Worker 整檔讀取（`openWholeDatabase`）：** 將精簡資料庫（包含 `.gz` 檔案）一次載入共用 Worker 的記憶體中，適用於單次請求的離線索引。
- **直接記憶體內 FTS5（`loadSlimWOFDatabase` + `WOFWasmPlaceLookup`）：** 將小型 WOF SQLite 檔案或 `Uint8Array` 直接載入 `@sqlite.org/sqlite-wasm`，適用於獨立靜態部署：

```ts
import { loadSlimWOFDatabase, WOFWasmPlaceLookup } from "@mailwoman/resolver-wof-wasm"
import wasmURL from "@sqlite.org/sqlite-wasm/sqlite3.wasm?url"

const { db } = await loadSlimWOFDatabase({ source: "/static/wof.db", wasmURL })
using lookup = new WOFWasmPlaceLookup({ db })

const matches = await lookup.findPlace({ text: "Springfield", placetype: "locality", country: "US" })
```

## 查詢與託管用戶端

| 子路徑                                          | 用途                                                                                 |
| ----------------------------------------------- | ------------------------------------------------------------------------------------ |
| `@mailwoman/resolver-wof-wasm/httpvfs/database` | `openRangeDatabase`、`openWholeDatabase`、`rangeWorkerMemory`、`isSQLiteReadFailure` |
| `@mailwoman/resolver-wof-wasm/httpvfs/resolver` | `WOFCandidateTableLookup` 與 `makeRangePolygonLookup`                                |
| `@mailwoman/resolver-wof-wasm/host-assets`      | 適用於 Vite 與靜態主機的 `stageSQLiteRuntimeAssets` 建置輔助工具                     |
| `@mailwoman/resolver-wof-wasm/browser-cascade`  | 與 `@mailwoman/codex` 郵遞區號層級對齊的瀏覽器標記選擇串聯                           |
| `@mailwoman/resolver-wof-wasm/remote/*`         | 針對託管自動完成、幾何圖形、POI 與街道路由的具型別 HTTP 用戶端                       |

## 相關套件

- [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver) — 樹狀結構解析與一致性檢查流程
- [`@mailwoman/resolver-wof-sqlite`](https://www.npmjs.com/package/@mailwoman/resolver-wof-sqlite) — Node.js SQLite 對應實作
- [Mailwoman 文件](https://mailwoman.post)

## 授權條款

採用 `AGPL-3.0-only OR LicenseRef-Commercial` 雙重授權。商業授權可免除 AGPL 的原始碼分享義務 — 請參閱 [mailwoman.post/license](https://mailwoman.post/license)。Who's On First 資料另行採用 CC-BY 4.0 授權。
