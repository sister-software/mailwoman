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

# @mailwoman/api

قدّم واجهة برمجة تطبيقات HTTP الموحدة لـ Mailwoman وواجهات OGC API المتوافقة مع المعايير (Common وFeatures وSearch وDGGS Part 1) من تطبيق Hono واحد خفيف الوزن، مع توثيق OpenAPI 3.1 حي.

حزمة `@mailwoman/api` مستقلة عن المحرك وتعتمد على معايير الويب (`fetch`)، بحيث يعمل التطبيق نفسه على Node.js أو Cloudflare Workers أو Deno. وعلى خلاف الحزم الشقيقة البديلة مباشرة من Mailwoman ([`@mailwoman/nominatim`](https://www.npmjs.com/package/@mailwoman/nominatim) و[`@mailwoman/photon`](https://www.npmjs.com/package/@mailwoman/photon) و[`@mailwoman/libpostal`](https://www.npmjs.com/package/@mailwoman/libpostal))، تستخدم مساراتها الأصلية مخططات صارمة مدقّقة بواسطة Zod وهياكل JSON متسقة.

## التثبيت

```sh
npm install @mailwoman/api @mailwoman/api-kit
```

## البدء السريع

```ts
import { createMailwomanAPI, type MailwomanAPIEngine } from "@mailwoman/api"
import { serveNode } from "@mailwoman/api-kit"

const engine: MailwomanAPIEngine = {
	parse: async (address, opts) => {
		/* return { input, components, tree, debug } from your Mailwoman pipeline */
	},
	geocode: async (address) => {
		/* return GeocodeResult */
	},
}

const app = createMailwomanAPI(engine)
serveNode({ fetch: app.fetch, port: 9895, hostname: "0.0.0.0" })
```

جميع دوال `MailwomanAPIEngine` اختيارية. عند حذف أي دالة تُرجع الواجهة رمز الحالة `501` (`/parse`) أو `503` (`/geocode` و`/batch` و`/reverse` و`/resolve` و`/reload`). أما `/format` فمربوط داخل الحزمة عبر [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex) ويعمل دون الحاجة إلى أي دالة في المحرك.

لإنشاء خادم OGC فقط، استورد `createOGCApp` من `@mailwoman/api` أو `@mailwoman/api/ogc`.

## نقاط النهاية

### مسارات Mailwoman الأصلية

| نقطة النهاية    | الطريقة   | جسم الطلب / الاستعلام                            | عند غياب دالة المحرك         |
| --------------- | --------- | ---------------------------------------------- | ---------------------------- |
| `/parse`        | GET, POST | `{ address, debug? }` أو `?address=`           | `501`                        |
| `/parse/batch`  | POST      | `{ addresses: string[], debug?, input_mode? }` | `501`                        |
| `/geocode`      | POST      | `{ address }`                                  | `503`                        |
| `/batch`        | POST      | `{ addresses: string[] }`                      | `503`                        |
| `/reverse`      | GET, POST | `{ lat, lon, layers?, limit? }` أو استعلام      | `503`                        |
| `/resolve`      | POST      | `{ tree: AddressTree, opts? }`                 | `503`                        |
| `/reload`       | POST      | —                                              | `503`                        |
| `/format`       | POST      | `{ components, country, options? }`            | متاح دائمًا                   |
| `/health`       | GET       | —                                              | `200` (الحالة + مدة التشغيل) |
| `/metrics`      | GET       | —                                              | متاح دائمًا                   |
| `/openapi.json` | GET       | —                                              | متاح دائمًا                   |

### مسارات OGC API ‏(Common وFeatures وSearch وDGGS Part 1)

تُحمَّل تلقائيًا عند تمرير `options.ogc`:

| نقطة النهاية                     | الطريقة | معاملات الاستعلام                     | ملاحظات                     |
| -------------------------------- | ------- | ---------------------------------- | -------------------------- |
| `/`                              | GET     | `?f=json\|html`                    | صفحة OGC الرئيسية          |
| `/conformance`                   | GET     | `?f=json\|html`                    | فئات التوافق مع OGC        |
| `/api`                           | GET     | `?f=json`                          | مستند OpenAPI 3.1 لـ OGC   |
| `/collections`                   | GET     | `?f=json\|html`                    | المجموعات المسجّلة          |
| `/collections/{id}`              | GET     | `?f=json\|html`                    | ملخص مجموعة واحدة          |
| `/collections/{id}/items`        | GET     | `?bbox=&limit=&offset=&f=`         | اختياري (`ogc.serveItems`) |
| `/search`                        | GET     | `?q=&collections=&bbox=&limit=&f=` | OGC API Search             |
| `/dggs`                          | GET     | `?f=json\|html`                    | فهرس DGGS Part 1           |
| `/dggs/{dggrsId}`                | GET     | `?f=json\|html`                    | البيانات الوصفية لـ DGGRS  |
| `/dggs/{dggrsId}/zones/{zoneId}` | GET     | `?f=json\|html`                    | ملخص المنطقة               |

تُرجع جميع استجابات الأخطاء `{ error: string, detail?: string }`. وتُحوَّل أخطاء التحقق من الطلبات إلى البنية نفسها بدلًا من كشف أخطاء Zod الخام.

## الخيارات

مرِّر وسيطًا ثانيًا إلى `createMailwomanAPI(engine, options?)`:

- `cors` — يرسل ترويسات CORS متساهلة (`Access-Control-Allow-Origin: *` و`GET, POST, OPTIONS`) افتراضيًا. اضبطه على `false` خلف وكيل عكسي يتولى إدارة CORS.
- `bodyLimitBytes` — يحدد الحد الأقصى لحجم جسم الطلب قبل التخزين المؤقت (الافتراضي `2 MiB`، ويعيد `413`).
- `batchMax` — يحدد الحد الأقصى لطول `addresses` في `POST /batch` و`POST /parse/batch` (الافتراضي `500`، ويعيد `413`).
- `osmProtection` — يضبط حدود المعدل والحصص اليومية لكل مفتاح (`rateLimit`)، وتسجيل التعداد التسلسلي لأرقام المباني (`enumeration`)، والاستبعاد من الدُفعات (`excludeFromBatch`، الافتراضي `true`)، واستخراج مفتاح العميل المخصص (`clientKey`).
- `ogc` — يحمِّل مسارات OGC API Common وFeatures وSearch وDGGS Part 1 باستخدام `OGCEngine` الخاص بك، و`baseURL` اختياري، و`dggsLayerReader` اختياري، وخيار `serveItems` الاختياري (`false` افتراضيًا).

## مصدر الإحداثيات وضمانات OpenStreetMap

يسمّي كل `GeocodeResult` سجلّه المصدر حرفيًا في `coordinate_source` (أو `null` للمراكز الإدارية أو الأماكن أو رموز Plus Codes):

```json
{
	"resolution_tier": "address_point",
	"coordinate_source": { "source": "openstreetmap:nz", "release": "2026-08-06" }
}
```

عندما يقدّم المحرك المتصل نتيجة أو تأييدًا يبدأ بـ `openstreetmap:`، تفرض `@mailwoman/api` أربع ضمانات تلقائيًا مع ترك المستويات غير التابعة لـ OSM دون تغيير:

- **حد المعدل والحصة لكل مفتاح:** يقيّد كل مفتاح عميل بـ 60 نتيجة مصدرها OSM في الدقيقة و1,000 نتيجة في اليوم (`429` مع `Retry-After`).
- **الاستبعاد من الدُفعات:** يمرّر `excludeOSMSources: true` في `POST /batch` ويزيل التأييد الثانوي من OSM.
- **الإسناد في HTTP وJSON:** يُرفق `X-Data-Attribution` و`Link: <https://www.openstreetmap.org/copyright>; rel="copyright"` وكائن `attribution` لكل نتيجة.
- **تسجيل التعداد التسلسلي:** يتتبع أرقام المباني المميزة لكل شارع داخل ذاكرة LRU محدودة ويسجّل تحذيرات `osm_enumeration_suspected`.

## المقاييس

تسجّل `POST /geocode` و`POST /batch` لقطات التوقيت عبر [`@mailwoman/api-kit`](https://www.npmjs.com/package/@mailwoman/api-kit). وتعرض `GET /metrics` النسب المئوية المباشرة لزمن الاستجابة والعدادات لكل مستوى.

## الترخيص

ترخيص مزدوج بموجب `AGPL-3.0-only OR LicenseRef-Commercial`. يُعفي الترخيص التجاري من التزامات مشاركة الشيفرة المصدرية في AGPL — راجع [mailwoman.post/license](https://mailwoman.post/license).

</div>
