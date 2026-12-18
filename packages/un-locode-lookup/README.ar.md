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
