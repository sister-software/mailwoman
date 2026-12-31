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
