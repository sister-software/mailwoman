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

# @mailwoman/evidence

حافظ على الفصل التام بين ما رصده مصدر البيانات وما استنتجه النموذج. توفّر هذه الحزمة الخفيفة أنواع TypeScript ومخططات Zod وبناة للمشاهدات والعلاقات والاحتمالات القبلية والاستبعادات المتحقق من تغطيتها وإسقاطات الاشتقاق.

## التثبيت

```sh
npm install @mailwoman/evidence
```

## البداية السريعة

```ts
import { Assertion, EvidenceSchema, observation, prior, relation } from "@mailwoman/evidence"

const observed = observation("example-register", null, { locality: "Paris" })
const membership = relation({
	source: "example-register",
	vintage: "2026-01-01",
	relationship: "locality belongs to region",
	assertion: Assertion.Authoritative,
})
const preference = prior("example-model", "locality", 0.8)

EvidenceSchema.parse(observed)
console.log(membership.score) // null
console.log(preference.kind) // "prior"
```

## نموذج الأدلة

| النوع         | ما يمثّله                                                                    |
| ------------- | --------------------------------------------------------------------------- |
| `observation` | قيمة مسترجعة من مصدر معرّف، مع تاريخ إصدار أو `null` عندما تكون غير مؤرّخة.   |
| `relation`    | رابط موثوق أو مستنتج بين الكيانات. ترفض العلاقات الموثوقة الدرجات الرقمية.   |
| `prior`       | وزن احتمالي يوجّه الترتيب دون إثبات مرشح أو استبعاده.                        |
| `exclusion`   | دليل سلبي يُنشأ عبر `requireExclusionBasis()` فقط عندما تسمح التغطية بالرفض. |

كما يصدّر نقطة الدخول الجذرية كلاً من `EpistemicStatus` و`Assertion` و`AssertedProposition` و`StatementKind` و`foldIdentity()` و`projectDerivation()` و`buildRegionClaim()`.

## الترخيص

ترخيص مزدوج بموجب `AGPL-3.0-only OR LicenseRef-Commercial`. يُعفي الترخيص التجاري من التزامات مشاركة الشيفرة المصدرية في AGPL — راجع [mailwoman.post/license](https://mailwoman.post/license).

</div>
