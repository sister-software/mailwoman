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

# @mailwoman/un-locode-lookup

حوّل أسماء الأماكن والإحداثيات إلى معرّفات التجارة والنقل UN/LOCODE (`US NYC`، `NL RTM`) دون اتصال بالإنترنت باستخدام `node:sqlite`. يطابق حسب رمز الدولة واسم المكان مع تطبيع علامات التشكيل، أو حسب أقرب إحداثي، ويتكامل مباشرةً مع [`@mailwoman/annotations`](https://www.npmjs.com/package/@mailwoman/annotations).

## التثبيت

```sh
npm install @mailwoman/un-locode-lookup
```

## البدء السريع

أنشئ قاعدة بيانات SQLite من قائمة رموز CSV الخاصة بـ UNECE UN/LOCODE، ثم استعلم منها عبر سطر الأوامر أو Node:

```sh
npx @mailwoman/un-locode-lookup build --csv code-list.csv --out un-locode.db
npx @mailwoman/un-locode-lookup --db un-locode.db --country NL --name "Rotterdam"
# {"unLocode":"NL RTM"}

npx @mailwoman/un-locode-lookup --db un-locode.db -- 40.7128 -74.0060
# {"unLocode":"US NYC"}
```

```ts
import { UNLocodeLookup, makeUNLocodeAnnotator } from "@mailwoman/un-locode-lookup"

using lookup = new UNLocodeLookup({ databasePath: "un-locode.db" })
lookup.byName("US", "New York") // "US NYC"
lookup.nearest(51.92, 4.48) // "NL RTM"

const annotator = makeUNLocodeAnnotator(lookup)
```

مطابقة الأسماء غير حساسة لحالة الأحرف وتطبّع علامات التشكيل. يجرّب `makeUNLocodeAnnotator()` دالة `byName()` أولاً عند توفر الدولة واسم المكان، ثم يلجأ إلى `nearest()` ضمن نطاق `maxKm` (الافتراضي 25 كم).

## إسناد البيانات والشروط

تأتي قائمة الرموز من إصدار [UNECE UN/LOCODE](https://unece.org/trade/cefact/unlocode-code-list-country-and-territory). لا تتضمن هذه الحزمة أي نسخة من مجموعة بيانات UN/LOCODE. راجع شروط النشر الخاصة بـ UNECE قبل إعادة توزيع قاعدة البيانات المنشأة أو استخدامها تجارياً.

## الترخيص

مرخّص بترخيص مزدوج بموجب `AGPL-3.0-only OR LicenseRef-Commercial`. يُلغي الترخيص التجاري التزامات مشاركة الشفرة المصدرية الخاصة بـ AGPL — انظر [mailwoman.post/license](https://mailwoman.post/license).

</div>
