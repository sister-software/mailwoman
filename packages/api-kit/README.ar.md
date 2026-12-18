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
