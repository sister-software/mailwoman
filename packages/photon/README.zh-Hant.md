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

# @mailwoman/photon

在 Mailwoman 之上提供相容 Photon 的自動補全與反向地理編碼 API，回傳 GeoJSON `FeatureCollection` 回應 — 不需要 Elasticsearch。

可將 `@mailwoman/photon` 接在 `leaflet-control-geocoder` 或 [`@mailwoman/maplibre-geocoder`](https://www.npmjs.com/package/@mailwoman/maplibre-geocoder) 等地圖搜尋元件之後，或與 [`@mailwoman/nominatim`](https://www.npmjs.com/package/@mailwoman/nominatim) 搭配進行結構化查詢。

## 快速開始

先下載一次全球地名辭典，然後啟動伺服器：

```sh
MAILWOMAN_DATA_ROOT="${MAILWOMAN_DATA_ROOT:-/tmp/mailwoman-data}" \
  npx mailwoman data pull places

MAILWOMAN_DATA_ROOT="${MAILWOMAN_DATA_ROOT:-/tmp/mailwoman-data}" \
  npx @mailwoman/photon serve --port 2322
```

立即測試正向與反向查詢：

```sh
curl "http://localhost:2322/api?q=1600+penn&limit=5&lat=38.9&lon=-77"
curl "http://localhost:2322/reverse?lat=38.8977&lon=-77.0365"
```

想在自架前先試用嗎？請直接測試託管試用端點 [https://photon.mailwoman.post](https://photon.mailwoman.post)。

或在 Node.js 專案中安裝：

```sh
npm install @mailwoman/photon @mailwoman/api-kit
```

## 端點

| 端點            | 行為                                                           |
| --------------- | -------------------------------------------------------------- |
| `/`             | 包含端點索引與範例查詢的 HTML 首頁                             |
| `/api`          | 以 GeoJSON `FeatureCollection` 回傳正向與即時輸入補全地理編碼  |
| `/reverse`      | 以 GeoJSON `FeatureCollection` 回傳基於 `lat`/`lon` 的反向查詢 |
| `/openapi.json` | 即時 OpenAPI 3.1 文件                                          |

查詢會透過 Mailwoman 的 FST 自動補全層與先解析後定位流程執行。

## 嵌入自有伺服器

`@mailwoman/photon` 對外提供符合 Web 標準 `fetch` 介面的 Hono 應用程式：

```ts
import { serveNode } from "@mailwoman/api-kit"
import { createPhotonApp, type PhotonEngine } from "@mailwoman/photon"

const engine: PhotonEngine = {/* search, reverse — backed by your Mailwoman pipeline */}

const app = createPhotonApp(engine)
serveNode({ fetch: app.fetch, port: 2322, hostname: "0.0.0.0" })
```

針對瀏覽器地圖元件預設啟用寬鬆 CORS（`Access-Control-Allow-Origin: *`）。當反向代理負責管理 CORS 標頭時，可使用 `--no-cors`（或 `createPhotonApp(engine, { cors: false })`）加以停用。

## 座標來源與 OSM 署名

由地址點或道路插值登錄表解析出的主要圖徵皆包含 `mailwoman.coordinate_source` 屬性。當維運人員在 `$MAILWOMAN_DATA_ROOT/db/osm/` 下掛載本機 OpenStreetMap 圖層時，受影響的圖徵亦會包含 `mailwoman.attribution`（`© OpenStreetMap contributors, ODbL 1.0, https://www.openstreetmap.org/copyright`），供地圖署名控制項使用。未掛載 OSM 圖層的部署絕不會輸出 OSM 資料或署名。詳見 [HTTP 介面參考](https://mailwoman.post/reference/http)。

## 授權條款

採用 `AGPL-3.0-only OR LicenseRef-Commercial` 雙重授權。商業授權免除 AGPL 原始碼共享義務 — 詳見 [mailwoman.post/license](https://mailwoman.post/license)。
