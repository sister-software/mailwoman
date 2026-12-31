<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-active.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/maplibre-geocoder

アクセシブルでテーマ変更可能なジオコーダー検索バーを、任意の MapLibre GL JS マップにそのまま組み込めます。React 依存は一切なく、Mailwoman、Photon、Nominatim、およびカスタムのオフライン WASM プロバイダー向けの型付きアダプターを備えています。

## インストール

```sh
npm install @mailwoman/maplibre-geocoder maplibre-gl
```

## クイックスタート

ARIA コンボボックスのアクセシビリティ、キーボード操作、デバウンス付きオートコンプリート、`flyTo` マーカー連携を備えた `MailwomanGeocoderControl` を MapLibre GL JS マップに追加します。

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

## ヘッドレス HTTP クライアントとプロトコルアダプター

`@mailwoman/maplibre-geocoder/api` は DOM 依存なしでブラウザ、Worker、Node.js からインポートできます。`createMailwomanGeocoderAPI` は `native`、`photon`、`nominatim`、`custom` の各モードで `@maplibre/maplibre-gl-geocoder` API を実装します。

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

すべての Carmen GeoJSON フィーチャは、`feature.properties.mailwoman` の下に Mailwoman の解決ティア、認識ステータス、座標の出所、配置種別、およびパース済みコンポーネントを保持します。

## CSS テーマ設定

組み込みのライトテーマとダークテーマを利用するには、`@mailwoman/maplibre-geocoder/styles.css` をインポートしてください。スタイルシートは自動的に `prefers-color-scheme: dark` に従い、`<html>` または `.mw-geocoder` の `data-theme="dark"` および `data-theme="light"` に応答します。

色、角丸、影、幅、タイポグラフィは `--mw-geocoder-*` CSS カスタムプロパティでカスタマイズできます。

```css
.mw-geocoder {
	--mw-geocoder-accent: #0f766e;
	--mw-geocoder-radius: 0.75rem;
	--mw-geocoder-width: 24rem;
}
```

## ライセンス

`Apache-2.0` ライセンスで提供されます（[`LICENSE`](./LICENSE) を参照）。Mailwoman サーバーおよびインプロセス・ランタイムパッケージは `AGPL-3.0-only OR LicenseRef-Commercial` のデュアルライセンスを維持します。詳細は [mailwoman.post/license](https://mailwoman.post/license) をご覧ください。
