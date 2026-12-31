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

# @mailwoman/codex

منسّق عناوين بريدية حسب الدولة، ومُدقّق لتخطيطات العناوين، ومولّد مفاتيح معيارية، ومكتبة مرجعية بريدية. تغطي المكتبة 197 دولة دون أي طلبات شبكية أو قواعد بيانات، وتعمل في بيئة Node والمتصفحات وعمال الحافة (edge workers).

## التثبيت

```sh
npm install @mailwoman/codex
```

## البدء السريع

```ts
import { formatAddress, formatAddressRow } from "@mailwoman/codex/address/format"

formatAddress(
	{ house_number: "1600", street: "Pennsylvania Ave NW", locality: "Washington", region: "DC", postcode: "20500" },
	"US"
)
// "1600 Pennsylvania Ave NW\nWashington, DC 20500"

formatAddress({ street: "Willy-Brandt-Straße", house_number: "1", locality: "Berlin", postcode: "10557" }, "DE", {
	singleLine: true,
})
// "Willy-Brandt-Straße 1, 10557 Berlin"

formatAddressRow({ locality: "Paris", region: "Île-de-France", postcode: "75008" }, "FR", { singleLine: true })
// { raw: "75008 Paris", components: { postcode: "75008", locality: "Paris" }, unplaced: ["region"], script: "latin" }
```

## التنسيق والتحقق والمطابقة

- **`formatAddress(components, country, options?)`** (`@mailwoman/codex/address/format`) تُنسّق أسطر المظروف البريدي افتراضيًا، أو تدمج الأسطر وفق اصطلاح السطر الواحد الخاص بكل دولة عند تمرير `singleLine: true`. لا تترك المكونات الناقصة أي فواصل زائدة، وتُعيد الدولة غير المعروفة `""`.
- **`formatAddressRow(components, country, options?)`** (`@mailwoman/codex/address/format`) تُعيد السلسلة المنسّقة مع المكونات الموضوعة وأي وسوم `unplaced` أسقطها تخطيط تلك الدولة، إلى جانب ترتيب الكتابة المختار.
- **`validateRequiredComponents(components, country, options?)`** (`@mailwoman/codex/address/validate`) تتحقق مما إذا كانت خريطة المكونات تستوفي جميع الحقول الإلزامية في التخطيط البريدي المسجّل للدولة.
- **`canonicalKey(components, options?)`** (`@mailwoman/codex/address/key`) تُنتج مفتاح مطابقة حتميًا بأحرف صغيرة وخاليًا من علامات التشكيل لربط السجلات.
- **`renderAddress(layout, components)`** (`@mailwoman/codex/address/render`) تُعيد مقاطع `AddressPiece[]` موسومة لمُبرِزات النص أو عارضات واجهة المستخدم المخصصة.

```ts
import { canonicalKey } from "@mailwoman/codex/address/key"
import { validateRequiredComponents } from "@mailwoman/codex/address/validate"

validateRequiredComponents(
	{ house_number: "1600", street: "Pennsylvania Ave NW", locality: "Washington", region: "DC", postcode: "20500" },
	"US"
)
// { status: "valid", country: "US", missing: [], ... }

canonicalKey({
	house_number: "123",
	street: "Main",
	street_suffix: "St",
	locality: "Portland",
	region: "OR",
	postcode: "97201",
})
// "123|main|st|portland|or|97201"
```

## جداول مرجعية حسب الدولة

يوفر التصدير الجذري جداول بريدية معيارية وأنواعًا مُمَيَّزة لأنظمة العناوين الكبرى (`us`, `fr`, `gb`, `de`, `ca`, `au`, `jp`, `nz`):

```ts
import { fr, us } from "@mailwoman/codex"

us.matchTrailingSuffix("Amphitheatre Pkwy")
// { canonical: "PARKWAY", matched: "Pkwy" }

fr.departementOfCodePostal("75008")
// "75"
```

| مساحة الأسماء | المحتويات                                                                                                |
| ------------ | -------------------------------------------------------------------------------------------------------- |
| `us`         | لواحق الشوارع وفق USPS Pub 28، الاتجاهات، مُعرّفات الوحدات، العناوين العسكرية، أنواع رموز ZIP، رموز الولايات |
| `fr`         | أدوات الرمز البريدي لـ La Poste، قواعد CEDEX، جداول département وrégion، أنواع الشوارع                   |
| `gb`         | أدوات الرمز البريدي لـ Royal Mail، الدول المكوّنة، اصطلاحات المدن البريدية                                 |
| `de`         | أدوات Postleitzahl لـ Deutsche Post، رموز Bundesland، لواحق الشوارع                                      |
| `ca`         | أدوات الرمز البريدي لـ Canada Post، رموز المقاطعات، فحوصات FSA الحضرية والريفية                          |
| `au`         | أدوات الرمز البريدي لـ Australia Post واختصارات الولايات                                                  |
| `jp`         | جداول المحافظات اليابانية وأدوات العناوين                                                                |
| `nz`         | أدوات الرمز البريدي والمناطق لنيوزيلندا                                                                  |

تُشتق هياكل أسطر العناوين من مكتبة [libaddressinput](https://github.com/google/libaddressinput) من Google (بترخيص Apache-2.0) ومن قوالب UPU S42.

## حزم ذات صلة

- [`mailwoman`](https://www.npmjs.com/package/mailwoman) — تحليل العناوين النصية الحرة إلى مكونات مهيكلة
- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — التحقق النحوي من الرموز البريدية واكتشاف النطاقات ومستويات الدقة
- [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver) — مطابقة الأشجار المحلّلة مع معجم جغرافي
- [وثائق Mailwoman](https://mailwoman.post)

## الترخيص

مرخّص ترخيصًا مزدوجًا بموجب `AGPL-3.0-only OR LicenseRef-Commercial`. يُعفي الترخيص التجاري من التزامات مشاركة الشيفرة المصدرية في AGPL — راجع [mailwoman.post/license](https://mailwoman.post/license).

</div>
