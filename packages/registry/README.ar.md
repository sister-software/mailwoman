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

مجمّع من لقطات مفتوحة مثبّتة: بيانات ISO 3166-1 وعضوية القارات من [Wikidata](https://www.wikidata.org/)‏ (CC0)، وملف `airports.csv` من [OurAirports](https://ourairports.com/) (ملك عام)، وسجل [IANA Language Subtag Registry](https://www.iana.org/assignments/language-subtag-registry/language-subtag-registry)‏ (CC0 1.0)، وتصنيفات فئات الدخل للدول من [البنك الدولي](https://www.worldbank.org/ext/en/legal/terms-conditions/datasets)‏ (CC BY 4.0).

## الترخيص

مرخّص بموجب `Apache-2.0` — راجع [`LICENSE`](./LICENSE) و[`NOTICE`](./NOTICE).

</div>
