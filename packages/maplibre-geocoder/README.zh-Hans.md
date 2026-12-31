<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-active.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/maplibre-geocoder

在任意 MapLibre GL JS 地图中快速嵌入无障碍、可定制主题的地理编码搜索栏——零 React 依赖，内置面向 Mailwoman、Photon、Nominatim 及自定义离线 WASM 提供方的类型化适配器。

## 安装

```sh
npm install @mailwoman/maplibre-geocoder maplibre-gl
```

## 快速开始

将 `MailwomanGeocoderControl` 添加到 MapLibre GL JS 地图中，开箱即支持 ARIA 组合框无障碍特性、键盘导航、防抖自动补全以及 `flyTo` 标记集成：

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

## 无头 HTTP 客户端与协议适配器

在浏览器、Worker 或 Node.js 中导入 `@mailwoman/maplibre-geocoder/api`，零 DOM 依赖。`createMailwomanGeocoderAPI` 在 `native`、`photon`、`nominatim` 和 `custom` 模式下实现了 `@maplibre/maplibre-gl-geocoder` API：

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

每个 Carmen GeoJSON 要素都在 `feature.properties.mailwoman` 下保留了 Mailwoman 的解析层级、认知状态、坐标来源、落点位置及已解析的地址组件。

## CSS 主题定制

导入 `@mailwoman/maplibre-geocoder/styles.css` 以使用内置的浅色和深色主题。该样式表会自动遵循 `prefers-color-scheme: dark`，并响应 `<html>` 或 `.mw-geocoder` 上的 `data-theme="dark"` 或 `data-theme="light"`。

通过 `--mw-geocoder-*` CSS 自定义属性自定义颜色、圆角、阴影、宽度和排版：

```css
.mw-geocoder {
	--mw-geocoder-accent: #0f766e;
	--mw-geocoder-radius: 0.75rem;
	--mw-geocoder-width: 24rem;
}
```

## 许可证

采用 `Apache-2.0` 许可（详见 [`LICENSE`](./LICENSE)）。Mailwoman 服务器与进程内运行时包仍采用 `AGPL-3.0-only OR LicenseRef-Commercial` 双重许可——详见 [mailwoman.post/license](https://mailwoman.post/license)。
