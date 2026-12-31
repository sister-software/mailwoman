<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-active.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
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

مرخّص بموجب `Apache-2.0` (راجع [`LICENSE`](./LICENSE)). يبقى خادم Mailwoman وحزم التشغيل المضمّنة تحت الترخيص المزدوج `AGPL-3.0-only OR LicenseRef-Commercial` — راجع [mailwoman.post/license](https://mailwoman.post/license).

</div>
