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

# @mailwoman/sqlite

عميل [Kysely](https://kysely.dev/) مكتوب بأنواع فوق وحدة `node:sqlite` المدمجة في Node.js، مقترن بدورة حياة ذرّية للبناء والختم لملفات قواعد البيانات المخصّصة للقراءة فقط.

## التثبيت

```sh
npm install @mailwoman/sqlite
```

يتطلب Node.js بالإصدار `^24.22.3 || >=26.13.1`.

## البدء السريع

```ts
import { DatabaseClient } from "@mailwoman/sqlite/client"

interface PlacesDatabase {
	places: { id: number; name: string }
}

using db = DatabaseClient.temp<PlacesDatabase>()

await db.schema
	.createTable("places")
	.addColumn("id", "integer", (col) => col.primaryKey())
	.addColumn("name", "text", (col) => col.notNull())
	.execute()

await db.insertInto("places").values({ id: 1, name: "Paris" }).execute()
const place = await db.selectFrom("places").selectAll().where("id", "=", 1).executeTakeFirst()
console.log(place?.name) // "Paris"
```

مرّر مسار ملف إلى `new DatabaseClient<PlacesDatabase>(path)` للحصول على قاعدة بيانات دائمة، أو استخدم `DatabaseClient.temp()` لاتصال في الذاكرة.

## فتح الملفات المبنية

افتح ملفات قواعد البيانات المخصّصة للقراءة فقط باستخدام `openBuiltClient`:

```ts
import { openBuiltClient } from "@mailwoman/sqlite/sealed"

using db = await openBuiltClient<PlacesDatabase>("/data/places.db")
const places = await db.selectFrom("places").selectAll().execute()
```

يفتح `openBuiltClient` القاعدة للقراءة فقط افتراضيًا. مرّر `{ write: true }` عند الكتابة إلى ملف تحضير غير مختوم. ترفض الملفات المختومة عمليات الكتابة برفع الخطأ `SealedArtifactError`. أدر دائمًا العميل المُعاد باستخدام `using`، لأن `Symbol.dispose` يغلق الاتصال بشكل متزامن.

## البناء والختم بشكل ذرّي

استخدم `buildSealedArtifact()` من `@mailwoman/sqlite/sealed/build` لإنشاء قواعد بيانات بديلة دون كشف ملفات مكتوبة جزئيًا:

1. استوعب الصفوف في قاعدة بيانات تحضير مؤقتة بجانب الوجهة.
2. نفّذ دالة الاستدعاء `finish` لبناء الفهارس وكتابة البيانات الوصفية والتحقق من الصفوف.
3. نفّذ عملية `VACUUM`، وثبّت سجل الكتابة المسبقة (write-ahead log)، واضبط الأذونات على `0444`، ثم استبدل الملف المكتمل في موضعه النهائي.

## أساسيات SQLite المباشرة

إلى جانب منشئات الاستعلامات والمخططات المكتوبة بأنواع من Kysely، يوفّر `DatabaseClient` الدالة `exec()` لتعليمات pragma والجداول الافتراضية، والدالة `prepare()` للعبارات المُعدّة المتزامنة، والدالة `function()` لتسجيل دوال SQLite مخصّصة. وتوفّر المسارات الفرعية الإضافية الكتابة المجمّعة (`./batched`) وفحص المخطط (`./introspection`) والفئة الأساسية `SQLiteLookup` (`./lookup`).

## حزم ذات صلة

- [`@mailwoman/resolver-wof-sqlite`](https://www.npmjs.com/package/@mailwoman/resolver-wof-sqlite) — عمليات بحث Who's On First على SQLite المبنية فوق هذا العميل
- [توثيق Mailwoman](https://mailwoman.post)

## الترخيص

مرخّص بترخيص مزدوج بموجب `AGPL-3.0-only OR LicenseRef-Commercial`. يُعفي الترخيص التجاري من التزامات مشاركة الشيفرة المصدرية في AGPL — راجع [mailwoman.post/license](https://mailwoman.post/license).

</div>
