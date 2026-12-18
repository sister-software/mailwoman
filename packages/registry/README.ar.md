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

# @mailwoman/registry

التحقق من المعرّفات الجغرافية واللغوية القياسية وتحليلها ومطابقتها المتقاطعة باستخدام أنواع TypeScript مميّزة (branded) ودون أي طلبات شبكة. يغطي دول ISO 3166-1، ومطارات IATA، ووسوم اللغات BCP 47، ولغات ISO 639، وأنظمة الكتابة ISO 15924، وتجمّعات الدول المقيّدة بالتاريخ، ومصنّف دفعات WebAssembly مسرّع بتعليمات SIMD.

## التثبيت

```sh
npm install @mailwoman/registry
```

## البدء السريع

```ts
import {
	alpha2ForAlpha3,
	groupingMembers,
	interpretCountryOrAirportCode,
	isCountryCodeAlpha2,
	parseLanguageTag,
	unicodeScriptsOf,
} from "@mailwoman/registry"

isCountryCodeAlpha2("GB") // true (narrows to ISO.CountryCode_3166_1_Alpha2)
alpha2ForAlpha3("AUS") // "AU"
interpretCountryOrAirportCode("AUS") // both Australia (ISO 3166-1) and Austin-Bergstrom Airport (IATA)
parseLanguageTag("JA-JPAN-JP") // canonical RFC 5646 tag: "ja-Jpan-JP"
unicodeScriptsOf("Jpan") // ["Hani", "Hira", "Kana"]
groupingMembers("eu", { at: "2026-12-10" }) // active EU member states on that date
```

## المسارات الفرعية وحجم الحزمة

استورد من المسارات الفرعية المحدّدة حتى لا يحتفظ مجمّع الحزم لديك إلا ببيانات البحث التي تستخدمها فعلاً:

| المسار الفرعي                                 | ما يوفّره                                                                                              |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `@mailwoman/registry/iso3166/alpha2`          | `isCountryCodeAlpha2`, `parseCountryCodeAlpha2` (مجموعة بتّات بحجم 85 بايت)                            |
| `@mailwoman/registry/iso3166/alpha3`          | `isCountryCodeAlpha3`, `parseCountryCodeAlpha3`                                                       |
| `@mailwoman/registry/iso3166/records`         | `getCountryByAlpha2`, `getCountryByAlpha3`, `getCountryByNumeric` (بما في ذلك الرموز المستخدمة سابقاً) |
| `@mailwoman/registry/iso3166/relations`       | `alpha2ForAlpha3`, `alpha3ForAlpha2`, `alpha2ForNumeric`                                              |
| `@mailwoman/registry/iata/airports/validate`  | `isAirportCode`, `parseAirportCode`                                                                   |
| `@mailwoman/registry/iata/airports/records`   | `getAirportByIATA`, `airportsInCountry`                                                               |
| `@mailwoman/registry/overlap/country-airport` | `isCountryAirportCollision`, `interpretCountryOrAirportCode`                                          |
| `@mailwoman/registry/bcp47/tag`               | `parseLanguageTag`, `isLanguageTag`, `impliedScript`                                                  |
| `@mailwoman/registry/iso639/languages`        | `parseLanguageSubtag`, `getLanguage` (نظام الكتابة المخفي، اللغة الكبرى، النطاق)                      |
| `@mailwoman/registry/iso15924/codes`          | `parseScriptCode`, `getScript`, `unicodeScriptsOf`, `isWrittenInScript`                               |
| `@mailwoman/registry/groupings`               | `getGrouping`, `groupingMembers`, `groupingsOf`, `isGroupingID` (التجمّعات السياسية والقارية)          |
| `@mailwoman/registry/normalize`               | `canonicalSpelling` (إزالة المسافات والتحويل إلى أحرف كبيرة صراحةً مع مؤشرات تدقيق)                    |

يتحقق كل دالة فحص من حالة الأحرف القياسية والطول مقابل اللقطة المجمّعة، مما يضيّق نوع `string` إلى نوعه المميّز. استخدم `inspectArtifact()` لقراءة ملف التعريف وبيانات التغطية الوصفية لأي أثر بيانات.

## تصنيف الدفعات عبر WebAssembly

صنّف دفعات كبيرة من الرموز المعبّأة المكوّنة من 3 أحرف في عبور حدودي واحد باستخدام وحدتي WebAssembly القياسية أو SIMD المضمّنتين:

```ts
import { readFile } from "node:fs/promises"

import { ClassifyMask, createRegistry, preferredWasmVariant, registryWasmURL } from "@mailwoman/registry/wasm"

const wasm = await readFile(registryWasmURL(preferredWasmVariant()))
const registry = await createRegistry({ wasm })

const packed = new TextEncoder().encode("AUSSFOGBR")
const masks = new Uint8Array(3)
registry.countryAirport.classifyManyInto(packed, masks)
// masks[0] === ClassifyMask.Country | ClassifyMask.Airport | ClassifyMask.Collision
```

## إسناد البيانات

مجمّع من لقطات مفتوحة مثبّتة: بيانات ISO 3166-1 وعضوية القارات من [Wikidata](https://www.wikidata.org/)‏ (CC0)، وملف `airports.csv` من [OurAirports](https://ourairports.com/) (ملك عام)، وسجل [IANA Language Subtag Registry](https://www.iana.org/assignments/language-subtag-registry/language-subtag-registry)‏ (CC0 1.0).

## الترخيص

مرخّص ترخيصاً مزدوجاً بموجب `AGPL-3.0-only OR LicenseRef-Commercial`. يُعفي الترخيص التجاري من التزامات مشاركة الشيفرة المصدرية في AGPL — راجع [mailwoman.post/license](https://mailwoman.post/license).

</div>
