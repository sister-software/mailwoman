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
