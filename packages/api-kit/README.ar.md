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

# @mailwoman/api-kit

أنشئ واجهات Hono البرمجية المتوافقة مع معايير الويب مع توليد فوري لمواصفات OpenAPI 3.1/3.0.3، واستضافة على Node.js، وأغلفة أخطاء متّسقة، ومقاييس زمن استجابة خفيفة الوزن.

توفّر `@mailwoman/api-kit` البنية التحتية المشتركة لـ HTTP المستخدمة عبر [`@mailwoman/api`](https://www.npmjs.com/package/@mailwoman/api) و[`@mailwoman/nominatim`](https://www.npmjs.com/package/@mailwoman/nominatim) و[`@mailwoman/photon`](https://www.npmjs.com/package/@mailwoman/photon) و[`@mailwoman/libpostal`](https://www.npmjs.com/package/@mailwoman/libpostal). تبقى مخططات النطاق والمسارات داخل الحزم المالكة لها.

## التثبيت

```sh
npm install @mailwoman/api-kit @hono/zod-openapi hono
```

## البدء السريع

```ts
import { OpenAPIHono } from "@hono/zod-openapi"
import { attachOpenAPIDocs, serveNode } from "@mailwoman/api-kit"

const app = new OpenAPIHono()
// Register routes with app.openapi(...)

attachOpenAPIDocs(app, { title: "my-api", version: "1.0.0" })
serveNode({ fetch: app.fetch, port: 8081, hostname: "0.0.0.0" })
```

الدالة `serveNode` هي نقطة الدخول الوحيدة الخاصة بـ Node. يبقى تطبيق `OpenAPIHono` الخاص بك معالج `fetch` قياسيًا يمكن نشره مباشرةً على Cloudflare Workers أو Deno أو Bun دون أي تعديل.

## ما تتضمنه الحزمة

- **استضافة Node (`serveNode`)** — تربط أي تطبيق `fetch` متوافق مع معايير الويب بخادم HTTP في Node.
- **مصدّرات OpenAPI (`attachOpenAPIDocs`، `emitOpenAPIDocuments`)** — تقدّم `/openapi.json` (OpenAPI 3.1) مباشرةً من جدول المسارات الحي، أو تُخرج كلا المستندين `{ v31, v30 }` لمولّدات شيفرة 3.0.3 القديمة.
- **توحيد الطلبات وحدودها** — تطبّع معاملات استعلام GET ونصوص JSON لطلبات POST قبل التحقق، مع فرض مشترك لـ `bodyLimit` (`413` للحمولات التي تتجاوز الحد).
- **أخطاء ومقاييس متّسقة** — تُخرج أغلفة `{ error, detail? }` عبر `errorResponse` وتسجّل مدرجات تكرارية لزمن الاستجابة لكل طبقة لنقاط نهاية `/metrics`.
- **حمايات استخراج OSM** — أدوات مساعدة مشتركة لتحديد المعدل والإسناد ومنع التعداد لواجهات برمجة تطبيقات الترميز الجغرافي التي ترفق طبقات OpenStreetMap.

## الترخيص

ترخيص مزدوج بموجب `AGPL-3.0-only OR LicenseRef-Commercial`. يُلغي الترخيص التجاري التزامات مشاركة الشيفرة المصدرية في AGPL — راجع [mailwoman.post/license](https://mailwoman.post/license).

</div>
