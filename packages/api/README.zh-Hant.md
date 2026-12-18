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

# @mailwoman/api

透過單一輕量級 Hono 應用程式提供 Mailwoman 的統一 HTTP API 與符合標準的 OGC API（Common、Features、Search 與 DGGS Part 1），並內建即時 OpenAPI 3.1 文件。

`@mailwoman/api` 與引擎解耦並遵循 Web 標準（基於 `fetch`），因此同一個應用程式可在 Node.js、Cloudflare Workers 或 Deno 上執行。與 Mailwoman 的直接替代兄弟套件（[`@mailwoman/nominatim`](https://www.npmjs.com/package/@mailwoman/nominatim)、[`@mailwoman/photon`](https://www.npmjs.com/package/@mailwoman/photon) 與 [`@mailwoman/libpostal`](https://www.npmjs.com/package/@mailwoman/libpostal)）不同，其原生路由使用嚴格的 Zod 驗證結構描述與一致的 JSON 回應封裝。

## 安裝

```sh
npm install @mailwoman/api @mailwoman/api-kit
```

## 快速開始

```ts
import { createMailwomanAPI, type MailwomanAPIEngine } from "@mailwoman/api"
import { serveNode } from "@mailwoman/api-kit"

const engine: MailwomanAPIEngine = {
	parse: async (address, opts) => {
		/* return { input, components, tree, debug } from your Mailwoman pipeline */
	},
	geocode: async (address) => {
		/* return GeocodeResult */
	},
}

const app = createMailwomanAPI(engine)
serveNode({ fetch: app.fetch, port: 9895, hostname: "0.0.0.0" })
```

`MailwomanAPIEngine` 中的每個方法皆為選用。未提供的方法會回應 `501`（`/parse`）或 `503`（`/geocode`、`/batch`、`/reverse`、`/resolve`、`/reload`）。`/format` 已透過 [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex) 內建接線，無需任何引擎方法即可運作。

若只需 OGC 伺服器，請從 `@mailwoman/api` 或 `@mailwoman/api/ogc` 匯入 `createOGCApp`。

## 端點

### 原生 Mailwoman 路由

| 端點            | 方法      | 請求主體 / 查詢參數                            | 缺少引擎方法時的回應     |
| --------------- | --------- | ---------------------------------------------- | ------------------------ |
| `/parse`        | GET, POST | `{ address, debug? }` 或 `?address=`           | `501`                    |
| `/parse/batch`  | POST      | `{ addresses: string[], debug?, input_mode? }` | `501`                    |
| `/geocode`      | POST      | `{ address }`                                  | `503`                    |
| `/batch`        | POST      | `{ addresses: string[] }`                      | `503`                    |
| `/reverse`      | GET, POST | `{ lat, lon, layers?, limit? }` 或查詢參數     | `503`                    |
| `/resolve`      | POST      | `{ tree: AddressTree, opts? }`                 | `503`                    |
| `/reload`       | POST      | —                                              | `503`                    |
| `/format`       | POST      | `{ components, country, options? }`            | 始終可用                 |
| `/health`       | GET       | —                                              | `200`（狀態 + 運作時間） |
| `/metrics`      | GET       | —                                              | 始終可用                 |
| `/openapi.json` | GET       | —                                              | 始終可用                 |

### OGC API 路由（Common、Features、Search、DGGS Part 1）

傳入 `options.ogc` 時會自動掛載：

| 端點                             | 方法 | 查詢參數                           | 備註                         |
| -------------------------------- | ---- | ---------------------------------- | ---------------------------- |
| `/`                              | GET  | `?f=json\|html`                    | OGC 首頁                     |
| `/conformance`                   | GET  | `?f=json\|html`                    | OGC 一致性類別               |
| `/api`                           | GET  | `?f=json`                          | OGC OpenAPI 3.1 文件         |
| `/collections`                   | GET  | `?f=json\|html`                    | 已註冊集合                   |
| `/collections/{id}`              | GET  | `?f=json\|html`                    | 單一集合摘要                 |
| `/collections/{id}/items`        | GET  | `?bbox=&limit=&offset=&f=`         | 選用啟用（`ogc.serveItems`） |
| `/search`                        | GET  | `?q=&collections=&bbox=&limit=&f=` | OGC API Search               |
| `/dggs`                          | GET  | `?f=json\|html`                    | DGGS Part 1 目錄             |
| `/dggs/{dggrsId}`                | GET  | `?f=json\|html`                    | DGGRS 中繼資料               |
| `/dggs/{dggrsId}/zones/{zoneId}` | GET  | `?f=json\|html`                    | 區域摘要                     |

所有錯誤回應皆回傳 `{ error: string, detail?: string }`。請求驗證失敗會對應至相同封裝格式，而不會直接暴露原始 Zod 錯誤。

## 選項

傳入第二個引數給 `createMailwomanAPI(engine, options?)`：

- `cors` — 預設傳送寬鬆的 CORS 標頭（`Access-Control-Allow-Origin: *`、`GET, POST, OPTIONS`）。若位於自行管理 CORS 的反向代理後方，請設為 `false`。
- `bodyLimitBytes` — 在緩衝前限制請求主體大小（預設 `2 MiB`，超過時回傳 `413`）。
- `batchMax` — 限制 `POST /batch` 與 `POST /parse/batch` 中 `addresses` 的長度（預設 `500`，超過時回傳 `413`）。
- `osmProtection` — 設定各用戶端金鑰的速率限制與每日配額（`rateLimit`）、連續門牌號碼列舉記錄（`enumeration`）、批次排除（`excludeFromBatch`，預設 `true`）與自訂用戶端金鑰擷取（`clientKey`）。
- `ogc` — 使用你的 `OGCEngine`、選用 `baseURL`、選用 `dggsLayerReader` 以及選用啟用的 `serveItems`（預設 `false`）掛載 OGC API Common、Features、Search 與 DGGS Part 1 路由。

## 座標來源與 OpenStreetMap 防護機制

每個 `GeocodeResult` 都會在 `coordinate_source` 中逐字標示其來源名錄（行政中心點、地點或 Plus Codes 為 `null`）：

```json
{
	"resolution_tier": "address_point",
	"coordinate_source": { "source": "openstreetmap:nz", "release": "2026-08-06" }
}
```

當所連接的引擎回傳 `openstreetmap:` 結果或佐證時，`@mailwoman/api` 會自動套用四項防護機制，同時維持非 OSM 層級不變：

- **依金鑰的速率限制與配額：** 將每個用戶端金鑰限制為每分鐘 60 筆、每日 1,000 筆來自 OSM 的結果（超過時回傳 `429` 與 `Retry-After`）。
- **批次排除：** 於 `POST /batch` 傳入 `excludeOSMSources: true`，並移除次要的 OSM 佐證。
- **HTTP 與 JSON 署名：** 附加 `X-Data-Attribution`、`Link: <https://www.openstreetmap.org/copyright>; rel="copyright"` 以及每筆結果的 `attribution` 物件。
- **連續列舉記錄：** 在有限容量的 LRU 記憶體中追蹤每條街道的不同門牌號碼，並記錄 `osm_enumeration_suspected` 警告。

## 指標

`POST /geocode` 與 `POST /batch` 會透過 [`@mailwoman/api-kit`](https://www.npmjs.com/package/@mailwoman/api-kit) 記錄計時快照。`GET /metrics` 提供即時延遲百分位數與各層級計數。

## 授權條款

採用 `AGPL-3.0-only OR LicenseRef-Commercial` 雙重授權。商業授權可豁免 AGPL 原始碼公開義務 — 詳見 [mailwoman.post/license](https://mailwoman.post/license)。
