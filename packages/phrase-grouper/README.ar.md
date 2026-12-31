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

# @mailwoman/phrase-grouper

اكتشف حدود العبارات المتماسكة في مدخلات العناوين ذات النص الحر باستخدام إشارات بنيوية عامة. تُصدر الحزمة مرشحات `PhraseProposal` مرتّبة للشوارع والمحليات والرموز البريدية واختصارات المناطق وأرقام المباني والأماكن دون الحاجة إلى معاجم لأسماء الأماكن.

## التثبيت

```sh
npm install @mailwoman/phrase-grouper @mailwoman/normalize @mailwoman/postcode
```

## بداية سريعة

```ts
import { normalize } from "@mailwoman/normalize"
import { groupPhrasesSync } from "@mailwoman/phrase-grouper"
import { computeQueryShape } from "@mailwoman/postcode/recognizer/query-shape"

const input = normalize("1600 Amphitheatre Parkway, Mountain View, CA 94043")
const proposals = groupPhrasesSync(input, computeQueryShape(input))

for (const proposal of proposals.slice(0, 4)) {
	console.log(proposal.kindHypothesis, proposal.span.body, proposal.confidence)
}
```

قد تتداخل المقترحات، وتكون مرتّبة من أعلى درجة ثقة إلى أدناها لكي تتمكن مرحلة التوفيق اللاحقة من اختيار أقوى تحليل غير متداخل.

## أنواع العبارات المقترحة

| النوع                 | المحفّزات البنيوية                                                    |
| --------------------- | -------------------------------------------------------------------- |
| `STREET_PHRASE`       | رقم متبوع بكلمات تبدأ بأحرف كبيرة أو أسماء شوارع تحتوي على شرطة      |
| `LOCALITY_PHRASE`     | تسلسل من كلمات تبدأ بأحرف كبيرة بعد فاصل أو بجانب منطقة أو رمز بريدي |
| `VENUE_PHRASE`        | عبارة تبدأ بأحرف كبيرة تسبق عبارة شارع                               |
| `POSTCODE`            | مقاطع الرموز البريدية التي تم التعرف عليها من `QueryShape`           |
| `REGION_ABBREVIATION` | اختصارات الولايات أو المقاطعات بالقرب من النهاية                      |
| `NUMERIC`             | رموز رقمية مستقلة (مرشحات لأرقام المباني)                             |
| `HYPHENATED_COMPOUND` | أسماء مركّبة بشرطة مثل `Winston-Salem`                                |

## واجهة البرمجة (API)

- `groupPhrasesSync(input, shape, locale?, opts?)` — مقترِح حدود متزامن ونقي يعيد `PhraseProposal[]`.
- `groupPhrases(input, shape, locale?, opts?)` — غلاف غير متزامن يطابق واجهة `RuntimePipelineStages` في `@mailwoman/core`.
- يتم تصدير القواعد الفردية (`scoreStreetPhrase` و`scoreLocalityPhrase` و`scoreVenuePhrase` و`scorePostcodePhrase` و`scoreRegionAbbreviation` و`scoreNumeric` و`scoreHyphenatedCompound` و`tokenizeSegment`) للاستخدام المباشر.

## حزم ذات صلة

- [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core) — منسّق مسار التشغيل الذي ينفّذ تجميع العبارات ومراجعته
- [`@mailwoman/kind-classifier`](https://www.npmjs.com/package/@mailwoman/kind-classifier) — يصنّف نوع الاستعلام العام
- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — يوفّر `computeQueryShape`
- [توثيق Mailwoman](https://mailwoman.post)

## الترخيص

مرخّص ترخيصًا مزدوجًا بموجب `AGPL-3.0-only OR LicenseRef-Commercial`. يُعفي الترخيص التجاري من التزامات مشاركة الشيفرة المصدرية في AGPL — راجع [mailwoman.post/license](https://mailwoman.post/license).

</div>
