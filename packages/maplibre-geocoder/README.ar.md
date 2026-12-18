<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-1d40bc?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

<div dir="rtl">

# @mailwoman/maplibre-geocoder

أضف شريط بحث للترميز الجغرافي يراعي إمكانية الوصول وقابل لتخصيص السمات إلى أي خريطة MapLibre GL JS — دون أي اعتماد على React، ومع محوّلات محدَّدة الأنواع لكل من Mailwoman وPhoton وNominatim ومزوّدي WASM المخصّصين دون اتصال.

## التثبيت

```sh
npm install @mailwoman/maplibre-geocoder maplibre-gl
```

## البدء السريع

أضف `MailwomanGeocoderControl` إلى خريطة MapLibre GL JS مع دعم إمكانية الوصول ARIA combobox، والتنقل بلوحة المفاتيح، والإكمال التلقائي المؤخَّر (debounced)، وتكامل علامات `flyTo`:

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

## عميل HTTP دون واجهة ومحوّل البروتوكول

استورد `@mailwoman/maplibre-geocoder/api` في المتصفحات أو بيئات Workers أو Node.js دون أي اعتماديات على DOM. ينفّذ `createMailwomanGeocoderAPI` واجهة برمجة `@maplibre/maplibre-gl-geocoder` عبر الأوضاع `native` و`photon` و`nominatim` و`custom`:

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

يحتفظ كل معلم Carmen GeoJSON بمستوى الدقة في Mailwoman، والحالة المعرفية، ومصدر الإحداثيات، والتموضع، والمكوّنات المحلَّلة ضمن `feature.properties.mailwoman`.

## تخصيص السمات عبر CSS

استورد `@mailwoman/maplibre-geocoder/styles.css` للاستفادة من السمتين الفاتحة والداكنة المضمّنتين. تحترم ورقة الأنماط تفضيل `prefers-color-scheme: dark` تلقائيًا وتستجيب للسمة `data-theme="dark"` أو `data-theme="light"` على `<html>` أو `.mw-geocoder`.

خصّص الألوان، ونصف قطر الزوايا، والظلال، والعرض، والخطوط باستخدام خصائص CSS المخصّصة `--mw-geocoder-*`:

```css
.mw-geocoder {
	--mw-geocoder-accent: #0f766e;
	--mw-geocoder-radius: 0.75rem;
	--mw-geocoder-width: 24rem;
}
```

## الترخيص

مرخّص بترخيص مزدوج تحت `AGPL-3.0-only OR LicenseRef-Commercial`. يُعفي الترخيص التجاري من التزامات مشاركة الشيفرة المصدرية في AGPL — راجع [mailwoman.post/license](https://mailwoman.post/license).

</div>
