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

# @mailwoman/geocoder-service

وجّه كل استعلام ترميز جغرافي بين واجهة API مستضافة ومحرك جاهز داخل المتصفح — مع اكتشاف تلقائي لانقطاع الاتصال، وتحويل تلقائي عند انتهاء المهلة، وتفويض اختياري إلى Ordnance Survey Data Hub.

تفصل حزمة `@mailwoman/geocoder-service` سياسة التوجيه عن التفاصيل الداخلية للمحرك، بحيث يظل المزودون البعيدون والمحليون قابلين للاستبدال وسهلَي الاختبار.

## التثبيت

```sh
npm install @mailwoman/geocoder-service
```

## البدء السريع: الأولوية للمزود المستضاف مع بديل محلي دون اتصال

يرسل `GeocoderService` الاستعلامات إلى المزود البعيد ما دام الجهاز متصلًا بالإنترنت، وينتقل تلقائيًا إلى مزود محلي جاهز عند انقطاع الاتصال، أو عندما يعيد المزود البعيد رمز `429` أو `5xx`، أو عند انقضاء `remoteDeadlineMs` (الافتراضي `6000` مللي ثانية):

```ts
import { GeocoderService, ProviderPlacement, type GeocoderProvider } from "@mailwoman/geocoder-service"

const remote: GeocoderProvider<string, { lat: number; lon: number }> = {
	id: "mailwoman-api",
	placement: ProviderPlacement.Remote,
	isReady: () => true,
	async geocode(query, { signal }) {
		const res = await fetch("https://api.mailwoman.post/geocode", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ address: query }),
			signal,
		})
		if (!res.ok) throw Object.assign(new Error("API error"), { status: res.status })
		return res.json()
	},
}

const local: GeocoderProvider<string, { lat: number; lon: number }> = {
	id: "browser-wasm",
	placement: ProviderPlacement.Local,
	isReady: () => true,
	async geocode(query) {
		/* run your in-browser Mailwoman worker */
		return { lat: 37.422, lon: -122.084 }
	},
}

const service = new GeocoderService({
	remote,
	local,
	connectivity: () => ({ online: navigator.onLine, reachable: true }),
	remoteDeadlineMs: 4000,
})

const outcome = await service.geocode("1600 Amphitheatre Parkway, Mountain View, CA")
console.log(outcome.providerID, outcome.placement, outcome.answer)
```

تُمرَّر استجابات الرفض `4xx` غير `429` مباشرةً بدلًا من الانتقال إلى البديل المحلي، حتى تصل الاستعلامات غير الصالحة إلى الجهة المستدعية.

## عملاء Ordnance Survey Data Hub (`@mailwoman/geocoder-service/os`)

استورد `@mailwoman/geocoder-service/os` للحصول على عملاء TypeScript برمجيين فقط لواجهات Ordnance Survey API. وفّر مفتاح OS Data Hub API المرخّص الخاص بك — لا تشحن هذه الحزمة أي بيانات OS أو PAF ولا تكتب أي استجابات API على القرص.

```ts
import {
	createOSHybridGeocoderProvider,
	createOSLinkedIdentifiersClient,
	createOSNGDFeaturesClient,
	createOSPlacesClient,
	OSHybridFallbackPolicy,
} from "@mailwoman/geocoder-service/os"

const apiKey = process.env.OS_DATA_HUB_API_KEY!

const placesClient = createOSPlacesClient({ apiKey })
const linkedClient = createOSLinkedIdentifiersClient({ apiKey })
const ngdClient = createOSNGDFeaturesClient({ apiKey })

// Direct OS Places lookup
const found = await placesClient.find({ query: "10 Downing Street, London SW1A 2AA" })

// Local-first hybrid provider: short-circuits non-GB and non-address queries locally,
// then delegates GB addresses to OS Places API with optional UPRN/USRN/TOID enrichment
const hybrid = createOSHybridGeocoderProvider({
	local: localMailwomanProvider,
	placesClient,
	linkedIdentifiersClient: linkedClient,
	enrichLinkedIdentifiers: true,
	fallbackOnError: OSHybridFallbackPolicy.Local,
})
```

## الصادرات الرئيسية

| نقطة الدخول                      | الصادرات                                                                                                                                                         |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@mailwoman/geocoder-service`    | `GeocoderService`, `DEFAULT_REMOTE_DEADLINE_MS`, `isUnavailableError`, `ProviderPlacement`, `GeocoderProvider`                                                   |
| `@mailwoman/geocoder-service/os` | `createOSPlacesClient`, `createOSLinkedIdentifiersClient`, `createOSNGDFeaturesClient`, `createOSHybridGeocoderProvider`, `OSHybridFallbackPolicy`, `OSAPIError` |

## الترخيص

مرخّص بترخيص مزدوج تحت `AGPL-3.0-only OR LicenseRef-Commercial`. يُلغي الترخيص التجاري التزامات مشاركة الشفرة المصدرية في AGPL — راجع [mailwoman.post/license](https://mailwoman.post/license).

</div>
