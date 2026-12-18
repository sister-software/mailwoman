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

採用 `AGPL-3.0-only OR LicenseRef-Commercial` 雙重授權。商業授權可免除 AGPL 的原始碼共享義務——請參閱 [mailwoman.post/license](https://mailwoman.post/license)。
