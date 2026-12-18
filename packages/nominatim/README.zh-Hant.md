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

# @mailwoman/nominatim

在 Mailwoman 之上執行相容 Nominatim 的正向與反向地理編碼 API — 免除 PostgreSQL，免除 `osm2pgsql` 匯入。

將任何現有的 Nominatim 用戶端（`geopy`、Leaflet、自訂 HTTP 程式碼）指向 `@mailwoman/nominatim`，即可開箱取得結構化地理編碼以及豐富的 OpenCage 風格註釋。

## 快速開始

先下載一次全球地名辭典，然後啟動伺服器：

```sh
MAILWOMAN_DATA_ROOT="${MAILWOMAN_DATA_ROOT:-/tmp/mailwoman-data}" \
  npx mailwoman data pull places

MAILWOMAN_DATA_ROOT="${MAILWOMAN_DATA_ROOT:-/tmp/mailwoman-data}" \
  npx @mailwoman/nominatim serve --port 8080
```

透過任何 Nominatim 用戶端進行查詢：

```python
from geopy.geocoders import Nominatim

geo = Nominatim(domain="localhost:8080", scheme="http")
geo.geocode("1600 Pennsylvania Ave NW, Washington DC", addressdetails=True)
geo.reverse((38.8977, -77.0365))
```

或在 Node.js 專案中安裝：

```sh
npm install @mailwoman/nominatim @mailwoman/api-kit
```

## 端點

| 端點            | 行為                                        | 狀態   |
| --------------- | ------------------------------------------- | ------ |
| `/`             | 包含端點索引與範例查詢的 HTML 首頁          | 已發布 |
| `/search`       | 自由文字 `q` 與結構化正向地理編碼           | 已發布 |
| `/reverse`      | 基於 `lat`/`lon` 的點於多邊形內反向地理編碼 | 已發布 |
| `/status`       | 健康檢查與內建資料庫建置日期                | 已發布 |
| `/openapi.json` | 即時 OpenAPI 3.1 文件                       | 已發布 |
| `/lookup`       | 解析已知地點 ID                             | 規劃中 |

資料存在時，`addressdetails=1` 可解析至 `house_number` 與 `road` 層級。需要邊輸入邊搜尋的自動補全嗎？請將此套件與 [`@mailwoman/photon`](https://www.npmjs.com/package/@mailwoman/photon) 搭配使用。

## 嵌入自有伺服器

`@mailwoman/nominatim` 與引擎解耦，對外提供符合 Web 標準 `fetch` 介面的 Hono 應用程式：

```ts
import { serveNode } from "@mailwoman/api-kit"
import { createNominatimApp, type NominatimEngine } from "@mailwoman/nominatim"

const engine: NominatimEngine = {/* search, reverse, lookup, status — backed by your Mailwoman pipeline */}

const app = createNominatimApp(engine)
serveNode({ fetch: app.fetch, port: 8080, hostname: "0.0.0.0" })
```

針對瀏覽器用戶端預設啟用寬鬆 CORS（`Access-Control-Allow-Origin: *`）。若部署於管理 CORS 標頭的反向代理後方，請傳入 `--no-cors`（或 `createNominatimApp(engine, { cors: false })`）。

## 豐富註釋與資料新鮮度

- **OpenCage 風格 `annotations`：** 包含 DMS、MGRS、geohash、Maidenhead、Mercator 座標、日照時間、朝拜方向、國旗、國際電話區號與幣別；安裝對應資料包後，亦提供 IANA 時區、UN/LOCODE 與 EU NUTS 代碼。
- **內建 `/status` 來源資訊：** 從各資料庫封裝的 `layer_manifest` 回報 `data_updated`，並搭配原生 `mailwoman.artifacts` 清單，讓您隨時掌握確切的建置日期。
- **座標來源與 OSM 署名：** 地址點結果包含 `mailwoman.coordinate_source`。當維運人員在 `$MAILWOMAN_DATA_ROOT/db/osm/` 下掛載本機 OpenStreetMap 圖層時，受影響的結果會自動將 ODbL 署名附加至 `licence`。未掛載 OSM 圖層的部署絕不會輸出 OSM 資料或署名。詳見 [HTTP 介面參考](https://mailwoman.post/reference/http)。

## 授權條款

採用 `AGPL-3.0-only OR LicenseRef-Commercial` 雙重授權。商業授權免除 AGPL 原始碼共享義務 — 詳見 [mailwoman.post/license](https://mailwoman.post/license)。
