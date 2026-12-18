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

# @mailwoman/fastify

أضف تحليل العناوين المحلي والترميز الجغرافي والبحث عن نقاط الاهتمام (POI) إلى أي تطبيق Fastify 5 بتسجيل إضافة واحدة — من دون الحاجة إلى أي خدمة ترميز جغرافي خارجية.

سجّل `@mailwoman/fastify` لتفعيل المسارات `/parse` و`/geocode` و`/poi` و`/health` المطابقة لحزمة [`@mailwoman/api`](https://www.npmjs.com/package/@mailwoman/api)، إضافةً إلى مُزخرف مُنمّط `fastify.mailwoman` للاستدعاءات البرمجية المباشرة.

## التثبيت

```sh
npm install @mailwoman/fastify fastify
```

## البدء السريع

```ts
import mailwomanFastify from "@mailwoman/fastify"
import Fastify from "fastify"

const app = Fastify()
await app.register(mailwomanFastify, {
	prefix: "/geo",
	candidateDatabasePath: "/data/wof/candidate.db",
})
await app.listen({ port: 8080 })
```

```sh
curl -sX POST http://localhost:8080/geo/geocode \
  -H "content-type: application/json" \
  -d '{"address":"350 5th Ave, New York, NY 10118"}'
```

## المسارات

يتشارك كل مسار مخططات الطلب والاستجابة مع `@mailwoman/api`:

| المسار          | الجسم / الاستعلام            | الاستجابة                                                                    |
| --------------- | -------------------------- | --------------------------------------------------------------------------- |
| `POST /parse`   | `{ address, input_mode? }` | المكوّنات المحلّلة والشجرة (`debug` تساوي `null`)                             |
| `GET /parse`    | `?address=`                | مماثل لمسار `POST /parse`                                                   |
| `POST /geocode` | `{ address, input_mode? }` | `GeocodeResult` (الإحداثيات ومستوى الدقة والتسلسل الإداري والمرشحون المرتّبون) |
| `POST /poi`     | `{ query }`                | نية POI والنتائج (`501` عند عدم تعيين `poiDatabasePath`)                    |
| `GET /health`   | —                          | `{ status, uptime_s, version }`                                             |

تُعيد مدخلات `address` أو `query` المفقودة أو الفارغة الاستجابة `400 { error, detail }`.

## المُزخرف البرمجي

استدعِ المحرك نفسه مباشرةً من أي معالج طلبات في Fastify:

```ts
const parsed = await app.mailwoman.parse("350 5th Ave, New York, NY 10118")
const geo = await app.mailwoman.geocode("Paris", { defaultCountry: "US" })
const poi = await app.mailwoman.poi("coffee near Union Square")
```

تقبل الدالة `geocode(text, options?)` خيارات لكل استدعاء:

| الخيار           | النوع                                       | التأثير                                       |
| ---------------- | ------------------------------------------- | --------------------------------------------- |
| `inputMode`      | `"auto"` أو `"formatted"` أو `"fragmented"` | نمط الإدخال المستخدم أثناء التحليل             |
| `bias`           | `Array<{ lat, lon, weight? }>`              | نقاط يُفضّل المُحلّل المرشحين القريبين منها       |
| `parentPlace`    | `{ id, source, strength }`                  | موقع أب يُقيّد نطاق كل عملية بحث لهذا الاستعلام   |
| `defaultCountry` | رمز ISO 3166-1 alpha-2                      | عامل تصفية للدولة مقصور على هذا الاستدعاء وحده |

## خيارات الإضافة

تُهيّئ الإضافة محركها بصورة كسولة عند أول طلب وتُغلقه تلقائيًا عند إيقاف Fastify.

| الخيار                  | النوع              | الغرض                                                                                                         |
| ----------------------- | ------------------ | ------------------------------------------------------------------------------------------------------------- |
| `candidateDatabasePath` | `string`           | المسار إلى `candidate.db`. يُفعّل جلسات الترميز الجغرافي الكاملة عبر الطبقات المثبّتة ضمن `$MAILWOMAN_DATA_ROOT` |
| `resolveDatabasePath`   | `string`           | قاعدة بيانات WOF الإدارية كخيار احتياطي عندما لا يُحلّ فهرس المرشحين الجغرافي النتيجة                             |
| `poiDatabasePath`       | `string`           | المسار إلى `poi.db`. يُفعّل `POST /poi` و`app.mailwoman.poi`                                                    |
| `locale`                | `string`           | تثبيت لغة/منطقة أوزان لهذا التسجيل (سجّل الإضافة مرتين ببادئات منفصلة لدعم أكثر من منطقة)                       |
| `prefix`                | `string`           | بادئة المسار مثل `"/geo"`                                                                                     |
| `pipeline`              | `InjectedPipeline` | دالة تحليل جاهزة أو بديل اختبار. يتجاوز تحميل الأوزان وتبقى مسؤولًا عن دورة حياتها                               |

عند إغفال كل من `candidateDatabasePath` و`resolveDatabasePath`، تعمل الإضافة بالأوزان فقط: يعمل `/parse` دون اتصال ويُعيد `/geocode` المكوّنات المحلّلة مع تعيين `lat` و`lon` إلى `null`.

## الترخيص

مرخّص بترخيص مزدوج تحت `AGPL-3.0-only OR LicenseRef-Commercial`. يُلغي الترخيص التجاري التزامات مشاركة الشفرة المصدرية في AGPL — راجع [mailwoman.post/license](https://mailwoman.post/license).

</div>
