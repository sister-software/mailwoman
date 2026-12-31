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

# @mailwoman/maplibre-geocoder

在任何 MapLibre GL JS 地圖中快速加入無障礙、可自訂主題的地理編碼搜尋列——零 React 相依性，提供針對 Mailwoman、Photon、Nominatim 及自訂離線 WASM 提供者的強型別轉接器。

## 安裝

```sh
npm install @mailwoman/maplibre-geocoder maplibre-gl
```

## 快速開始

將 `MailwomanGeocoderControl` 加入 MapLibre GL JS 地圖，立即獲得 ARIA 組合方塊無障礙支援、鍵盤導覽、防抖自動補全與 `flyTo` 標記整合：

```ts
import { MailwomanGeocoderControl } from "@mailwoman/maplibre-geocoder"
import * as maplibregl from "maplibre-gl"

import "@mailwoman/maplibre-geocoder/styles.css"

const map = new maplibregl.Map({
	container: "map",
	style: "https://tiles.mailwoman.post/styles/light.json",
	center: [-73.9857, 40.7484],
	zoom: 12,
})

map.addControl(
	new MailwomanGeocoderControl({
		apiURL: "https://api.mailwoman.post",
		autocompleteURL: "https://places.mailwoman.post",
		maplibre: maplibregl,
		onResult(feature) {
			console.log(feature.place_name, feature.center, feature.properties.mailwoman)
		},
	}),
	"top-left"
)
```

## 無頭 HTTP 用戶端與協定轉接器

在瀏覽器、Worker 或 Node.js 中匯入 `@mailwoman/maplibre-geocoder/api`，零 DOM 相依性。`createMailwomanGeocoderAPI` 在 `native`、`photon`、`nominatim` 與 `custom` 模式下實作 `@maplibre/maplibre-gl-geocoder` API：

```ts
import { createMailwomanAPIClient, createMailwomanGeocoderAPI } from "@mailwoman/maplibre-geocoder/api"

// MapLibre GL Geocoder adapter (works with native, photon, nominatim, or custom providers)
const geocoderAPI = createMailwomanGeocoderAPI({
	mode: "photon",
	apiURL: "http://localhost:2322",
	limit: 5,
})

const collection = await geocoderAPI.forwardGeocode({ query: "1600 Pennsylvania Ave NW" })

// Direct typed client for native Mailwoman endpoints
const client = createMailwomanAPIClient({
	apiURL: "https://api.mailwoman.post",
	autocompleteURL: "https://places.mailwoman.post",
})

const result = await client.geocode("350 5th Ave, New York, NY 10118")
const suggestions = await client.suggest("New Yo", { limit: 5 })
```

每筆 Carmen GeoJSON 圖徵都在 `feature.properties.mailwoman` 下完整保留 Mailwoman 的解析層級、認知狀態、座標來源、落點位置與已解析的地址元件。

## CSS 佈景主題

匯入 `@mailwoman/maplibre-geocoder/styles.css` 以使用內建的淺色與深色佈景主題。樣式表會自動遵循 `prefers-color-scheme: dark`，並回應 `<html>` 或 `.mw-geocoder` 上的 `data-theme="dark"` 或 `data-theme="light"`。

使用 `--mw-geocoder-*` CSS 自訂屬性自訂顏色、圓角、陰影、寬度與字體排版：

```css
.mw-geocoder {
	--mw-geocoder-accent: #0f766e;
	--mw-geocoder-radius: 0.75rem;
	--mw-geocoder-width: 24rem;
}
```

## 授權條款

採 `Apache-2.0` 授權（詳見 [`LICENSE`](./LICENSE)）。Mailwoman 伺服器與程序內執行階段套件仍採 `AGPL-3.0-only OR LicenseRef-Commercial` 雙重授權——請參閱 [mailwoman.post/license](https://mailwoman.post/license)。
