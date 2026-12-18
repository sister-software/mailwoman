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
- يتم تصدير القواعد الفردية (`scoreStreetPhrase` و`scoreLocalityPhrase` و`scoreVenuePhrase` و`scorePostcode` و`scoreRegionAbbreviation` و`scoreNumeric` و`scoreHyphenatedCompound` و`tokenizeSegment`) للاستخدام المباشر.

## حزم ذات صلة

- [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core) — منسّق مسار التشغيل الذي ينفّذ تجميع العبارات ومراجعته
- [`@mailwoman/kind-classifier`](https://www.npmjs.com/package/@mailwoman/kind-classifier) — يصنّف نوع الاستعلام العام
- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — يوفّر `computeQueryShape`
- [توثيق Mailwoman](https://mailwoman.post)

## الترخيص

مرخّص ترخيصًا مزدوجًا بموجب `AGPL-3.0-only OR LicenseRef-Commercial`. يُعفي الترخيص التجاري من التزامات مشاركة الشيفرة المصدرية في AGPL — راجع [mailwoman.post/license](https://mailwoman.post/license).

</div>
