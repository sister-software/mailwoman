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

# @mailwoman/libpostal

在 Mailwoman 的神經地址解析器之上執行相容 libpostal 的 `/parse` 與 `/expand` HTTP API，無需 C 工具鏈、原生 `libpostal` 建置或地名辭典。

只需一行指令即可啟動伺服器，並將現有的 `libpostal` HTTP 用戶端直接指向它。

## 快速開始

```sh
npx @mailwoman/libpostal serve --port 8081
```

```sh
curl -s "http://localhost:8081/parse?query=1600+Pennsylvania+Ave+NW,+Washington+DC+20500"
# [
#   {"label":"house_number","value":"1600"},
#   {"label":"road","value":"Pennsylvania Ave NW"},
#   {"label":"city","value":"Washington"},
#   {"label":"state","value":"DC"},
#   {"label":"postcode","value":"20500"}
# ]
```

或在 Node.js 專案中安裝：

```sh
npm install @mailwoman/libpostal @mailwoman/api-kit
```

## 端點

| 端點            | libpostal 對應功能                             |
| --------------- | ---------------------------------------------- |
| `/`             | 包含端點索引與範例的 HTML 首頁                 |
| `/parse`        | `parse_address` — 有序 `[{ label, value }]` 對 |
| `/expand`       | `expand_address` — 確定性的標準化變體          |
| `/openapi.json` | 即時 OpenAPI 3.1 文件                          |

`/parse` 與 `/expand` 皆接受 `GET` 查詢字串及 `POST` JSON 主體。`/parse` 透過 `COMPONENT_TO_LIBPOSTAL` 將 Mailwoman 的 `ComponentTag` 標籤對應至 libpostal 標籤（`street` → `road`、`locality` → `city`、`region` → `state` 等）。

Mailwoman 的標準化屬於確定性運算，因此 `/expand` 會回傳原始輸入及其標準化與縮寫展開形式，而非 libpostal 的機率型多變體假設。

## 嵌入自有伺服器

`createLibpostalApp` 會回傳符合 Web 標準 `fetch` 介面的 Hono 應用程式，可直接用於 Node.js、Cloudflare Workers、Deno 或 Bun：

```ts
import { serveNode } from "@mailwoman/api-kit"
import { createLibpostalApp, type LibpostalEngine } from "@mailwoman/libpostal"

const engine: LibpostalEngine = {
	async parse(query) {
		/* return [{ classification, value }] from your parser */
	},
}

const app = createLibpostalApp(engine)
serveNode({ fetch: app.fetch, port: 8081, hostname: "0.0.0.0" })
```

針對瀏覽器用戶端預設啟用寬鬆 CORS（`Access-Control-Allow-Origin: *`）。當反向代理負責處理 CORS 時，可使用 `--no-cors`（或 `createLibpostalApp(engine, { cors: false })`）將其停用。

## 資料來源

由於 libpostal 回傳的解析與展開結果不含座標，`@mailwoman/libpostal` 不會讀取任何地址點圖層，也不會提供 OpenStreetMap 資料。如需附帶來源與署名欄位的地理編碼介面，詳見 [HTTP 介面參考](https://mailwoman.post/reference/http)。

## 授權條款

採用 `AGPL-3.0-only OR LicenseRef-Commercial` 雙重授權。商業授權免除 AGPL 原始碼共享義務 — 詳見 [mailwoman.post/license](https://mailwoman.post/license)。
