<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-1d40bc?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/maplibre-geocoder

React 의존성 없이 어떤 MapLibre GL JS 지도에도 접근성과 테마 커스터마이징을 갖춘 지오코더 검색창을 손쉽게 추가하세요. Mailwoman, Photon, Nominatim 및 커스텀 오프라인 WASM 제공자를 위한 타입 어댑터를 포함합니다.

## 설치

```sh
npm install @mailwoman/maplibre-geocoder maplibre-gl
```

## 빠른 시작

ARIA 콤보박스 접근성, 키보드 내비게이션, 디바운스 자동완성, `flyTo` 마커 연동을 지원하는 `MailwomanGeocoderControl`을 MapLibre GL JS 지도에 추가합니다:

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

## 헤드리스 HTTP 클라이언트 및 프로토콜 어댑터

DOM 의존성 없이 브라우저, Workers 또는 Node.js에서 `@mailwoman/maplibre-geocoder/api`를 임포트하세요. `createMailwomanGeocoderAPI`는 `native`, `photon`, `nominatim`, `custom` 모드 전반에서 `@maplibre/maplibre-gl-geocoder` API를 구현합니다:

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

모든 Carmen GeoJSON 피처는 `feature.properties.mailwoman` 아래에 Mailwoman의 해상도 단계, 인식 상태, 좌표 출처, 배치 정보 및 파싱된 구성 요소를 보존합니다.

## CSS 테마 지정

내장된 라이트 및 다크 테마를 사용하려면 `@mailwoman/maplibre-geocoder/styles.css`를 임포트하세요. 스타일시트는 `prefers-color-scheme: dark`를 자동으로 따르며 `<html>` 또는 `.mw-geocoder`의 `data-theme="dark"` 및 `data-theme="light"`에 반응합니다.

`--mw-geocoder-*` CSS 사용자 지정 속성으로 색상, 모서리 반경, 그림자, 너비 및 타이포그래피를 커스터마이징할 수 있습니다:

```css
.mw-geocoder {
	--mw-geocoder-accent: #0f766e;
	--mw-geocoder-radius: 0.75rem;
	--mw-geocoder-width: 24rem;
}
```

## 라이선스

`AGPL-3.0-only OR LicenseRef-Commercial` 이중 라이선스로 제공됩니다. 상용 라이선스는 AGPL 소스 공개 의무를 면제합니다 — 자세한 내용은 [mailwoman.post/license](https://mailwoman.post/license)를 참고하세요.
