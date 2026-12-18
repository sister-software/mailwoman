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

# @mailwoman/api-kit

建構符合 Web 標準的 Hono API，具備即時 OpenAPI 3.1/3.0.3 產生、Node.js 託管、一致的錯誤封裝格式與輕量級延遲指標。

`@mailwoman/api-kit` 提供共用的 HTTP 基礎元件，供 [`@mailwoman/api`](https://www.npmjs.com/package/@mailwoman/api)、[`@mailwoman/nominatim`](https://www.npmjs.com/package/@mailwoman/nominatim)、[`@mailwoman/photon`](https://www.npmjs.com/package/@mailwoman/photon) 與 [`@mailwoman/libpostal`](https://www.npmjs.com/package/@mailwoman/libpostal) 使用。領域結構描述與路由仍保留於各自所屬的套件內。

## 安裝

```sh
npm install @mailwoman/api-kit @hono/zod-openapi hono
```

## 快速開始

```ts
import { OpenAPIHono } from "@hono/zod-openapi"
import { attachOpenAPIDocs, serveNode } from "@mailwoman/api-kit"

const app = new OpenAPIHono()
// Register routes with app.openapi(...)

attachOpenAPIDocs(app, { title: "my-api", version: "1.0.0" })
serveNode({ fetch: app.fetch, port: 8081, hostname: "0.0.0.0" })
```

`serveNode` 是唯一專屬於 Node 的進入點。您的 `OpenAPIHono` 應用程式仍是標準的 `fetch` 處理常式，無須修改即可直接部署至 Cloudflare Workers、Deno 或 Bun。

## 內容包含

- **Node 託管（`serveNode`）** — 將任何符合 Web 標準的 `fetch` 應用程式繫結至 Node HTTP 伺服器。
- **OpenAPI 輸出器（`attachOpenAPIDocs`、`emitOpenAPIDocuments`）** — 直接從即時路由表提供 `/openapi.json`（OpenAPI 3.1），或同時輸出 `{ v31, v30 }` 文件供舊版 3.0.3 程式碼產生器使用。
- **請求標準化與限制** — 在驗證前正規化 GET 查詢參數與 JSON POST 內容，並共用執行 `bodyLimit`（承載過大時回傳 `413`）。
- **一致的錯誤與指標** — 透過 `errorResponse` 輸出 `{ error, detail? }` 封裝，並為 `/metrics` 端點記錄分層延遲直方圖。
- **OSM 擷取防護** — 為附加 OpenStreetMap 圖層的地理編碼 API 提供共用的速率限制、署名與防列舉輔助函式。

## 授權

採 `AGPL-3.0-only OR LicenseRef-Commercial` 雙重授權。商業授權可免除 AGPL 原始碼公開義務——請見 [mailwoman.post/license](https://mailwoman.post/license)。
