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

# @mailwoman/fastify

只需一次外掛註冊，即可為任何 Fastify 5 應用程式加入本機地址解析、地理編碼與 POI 搜尋功能 — 無需外部地理編碼服務。

註冊 `@mailwoman/fastify` 可掛載與 [`@mailwoman/api`](https://www.npmjs.com/package/@mailwoman/api) 相符的 `/parse`、`/geocode`、`/poi` 與 `/health` 路由，並提供具型別定義的 `fastify.mailwoman` 裝飾器以便直接以程式呼叫。

## 安裝

```sh
npm install @mailwoman/fastify fastify
```

## 快速開始

```ts
import mailwomanFastify from "@mailwoman/fastify"
import Fastify from "fastify"

const app = Fastify()
await app.register(mailwomanFastify, {
	prefix: "/geo",
	candidateDatabasePath: "/data/wof/candidate.db",
})
await app.listen({ port: 8080 })
```

```sh
curl -sX POST http://localhost:8080/geo/geocode \
  -H "content-type: application/json" \
  -d '{"address":"350 5th Ave, New York, NY 10118"}'
```

## 路由

所有路由皆與 `@mailwoman/api` 共用請求與回應結構描述：

| 路由            | 內容 / 查詢參數            | 回應                                                      |
| --------------- | -------------------------- | --------------------------------------------------------- |
| `POST /parse`   | `{ address, input_mode? }` | 解析後的元件與結構樹（`debug` 為 `null`）                 |
| `GET /parse`    | `?address=`                | 與 `POST /parse` 相同                                     |
| `POST /geocode` | `{ address, input_mode? }` | `GeocodeResult`（座標、解析層級、行政階層、排序候選結果） |
| `POST /poi`     | `{ query }`                | POI 意圖與結果（未設定 `poiDatabasePath` 時回傳 `501`）   |
| `GET /health`   | —                          | `{ status, uptime_s, version }`                           |

缺少或空白的 `address` 或 `query` 輸入將回傳 `400 { error, detail }`。

## 程式化裝飾器

可在任何 Fastify 處理函式中直接呼叫同一個引擎：

```ts
const parsed = await app.mailwoman.parse("350 5th Ave, New York, NY 10118")
const geo = await app.mailwoman.geocode("Paris", { defaultCountry: "US" })
const poi = await app.mailwoman.poi("coffee near Union Square")
```

`geocode(text, options?)` 支援每次呼叫傳入請求選項：

| 選項             | 型別                                      | 效果                               |
| ---------------- | ----------------------------------------- | ---------------------------------- |
| `inputMode`      | `"auto"`、`"formatted"` 或 `"fragmented"` | 解析時使用的輸入格式類型           |
| `bias`           | `Array<{ lat, lon, weight? }>`            | 解析器優先選擇其附近的座標點       |
| `parentPlace`    | `{ id, source, strength }`                | 限定本次查詢每次查找範圍的上層地點 |
| `defaultCountry` | ISO 3166-1 alpha-2 代碼                   | 僅套用於本次呼叫的國家／地區篩選器 |

## 外掛選項

外掛會在收到第一個請求時延遲初始化引擎，並在 Fastify 關閉時自動結束。

| 選項                    | 型別               | 用途                                                                                  |
| ----------------------- | ------------------ | ------------------------------------------------------------------------------------- |
| `candidateDatabasePath` | `string`           | `candidate.db` 路徑。啟用跨 `$MAILWOMAN_DATA_ROOT` 下已安裝圖層的完整地理編碼工作階段 |
| `resolveDatabasePath`   | `string`           | 當候選地名錄無法解析時使用的 WOF 行政區劃備援資料庫                                   |
| `poiDatabasePath`       | `string`           | `poi.db` 路徑。啟用 `POST /poi` 與 `app.mailwoman.poi`                                |
| `locale`                | `string`           | 為此次註冊固定權重語系（若需多個語系，請在不同前綴下註冊多次）                        |
| `prefix`                | `string`           | 路由前綴，例如 `"/geo"`                                                               |
| `pipeline`              | `InjectedPipeline` | 預先建置的解析函式或測試替身。略過權重載入，由呼叫端自行管理其生命週期                |

同時省略 `candidateDatabasePath` 與 `resolveDatabasePath` 時，外掛僅以權重模式執行：`/parse` 可離線運作，`/geocode` 會回傳解析後的元件並將 `lat` 與 `lon` 設為 `null`。

## 授權條款

採用 `AGPL-3.0-only OR LicenseRef-Commercial` 雙重授權。商業授權可免除 AGPL 原始碼分享義務 — 詳見 [mailwoman.post/license](https://mailwoman.post/license)。
