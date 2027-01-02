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

# @mailwoman/record

أنشئ سجلات نظيفة بلغة TypeScript خالصة للمطابقة وإزالة التكرارات المعتمدة على الترميز الجغرافي أولًا. وحّد العناوين البريدية، وحلّل أسماء الأشخاص بما تشمله من ألقاب ولواحق وأدوات ألقاب العائلات، وأزل الصيغ القانونية من أسماء المؤسسات مع مراعاة الولاية القضائية والمجال.

## التثبيت

```sh
npm install @mailwoman/record
```

## البداية السريعة

```ts
import { canonicalizeOrganizationName, parsePersonName, toPostalAddress } from "@mailwoman/record"

const address = toPostalAddress(
	{ house_number: "1600", road: "Amphitheatre Parkway", city: "Mountain View", state: "CA", postcode: "94043" },
	{ country: "US" }
)
// { blockingKey: "hn=1600|st=amphitheatre parkway|loc=mountain view|reg=ca|pc=94043", formatted: "…", geocode: null, … }

parsePersonName("Dr. Elena de la Vega, MD")
// { prefix: "Dr.", given: "Elena", middle: null, family: "Vega", familyParticle: "de la", suffix: "MD", nickname: null }

canonicalizeOrganizationName("Acme Health LLC dba Acme Clinic")
// { raw: "…", canonical: "acme health", designations: ["llc"], dba: "acme clinic" }
```

## الموحِّدات

- **سجلات العناوين** (`@mailwoman/record/address`) — تقرن الدالة `toPostalAddress()` المكوّنات المحلَّلة بمفتاح مطابقة حتمي وسلسلة منسّقة من [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex)، وتُرفق `withGeocode()` الإحداثيات المحلولة وبيانات التسلسل الهرمي.
- **أسماء الأشخاص** (`@mailwoman/record/name`) — تفصل الدالة `parsePersonName()` البادئات والأسماء الأولى والوسطى وأدوات ألقاب العائلات (`van` و`de la` و`von`) وأسماء العائلات واللواحق الجيلية والمهنية والكنى، بما في ذلك الصيغة المعكوسة `Last, First`.
- **أسماء المؤسسات** (`@mailwoman/record/organization`) — تستخرج الدالة `canonicalizeOrganizationName()` عبارات الاسم التجاري (DBA) وتزيل الصيغ القانونية (`LLC` و`GmbH` و`SAS`)، مع حزم اختيارية من `{ jurisdiction, domain }` (مثل `{ domain: "healthcare" }` للحفاظ على الاختصارات الطبية).

اجمع هذه الموحِّدات مع [`@mailwoman/match`](https://www.npmjs.com/package/@mailwoman/match) أو [`@mailwoman/entity-resolution`](https://www.npmjs.com/package/@mailwoman/entity-resolution) لربط السجلات بشكل متكامل.

## الترخيص

ترخيص مزدوج بموجب `AGPL-3.0-only OR LicenseRef-Commercial`. يُعفي الترخيص التجاري من التزامات مشاركة الشيفرة المصدرية في AGPL — راجع [mailwoman.post/license](https://mailwoman.post/license).

</div>
