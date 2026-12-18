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

# @mailwoman/locale-hint

كشف سريع للإعدادات المحلية من دون قواميس لاستعلامات العناوين. يستنتج `LocaleHint` مرتبًا من تركيبة أنظمة الكتابة، وتنسيقات الرموز البريدية، وتفضيلات المستدعي دون تحميل قواميس أسماء الأماكن.

## التثبيت

```sh
npm install @mailwoman/locale-hint @mailwoman/postcode
```

## بداية سريعة

```ts
import { detectLocale } from "@mailwoman/locale-hint"
import { computeQueryShape } from "@mailwoman/postcode/recognizer/query-shape"

const shape = computeQueryShape("10 Downing Street, London SW1A 2AA")
const hint = detectLocale(shape)

console.log(hint.locale) // "en-GB"
console.log(hint.confidence, hint.source)
console.log(hint.alternatives)
```

## كيف تعمل الأولوية

تعمل الدالة `detectLocale(shape, opts?)` بشكل متزامن وتعيد `LocaleHint` يحتوي على `locale` المختار، و`confidence`، و`alternatives` المرتبة، ونسب `script` المكتشفة، و`source`:

1. **تلميح المستدعي الصريح (`opts.hint`):** يفوز دائمًا بقيمة `source: "caller"` وثقة `1`، مع الاستمرار في تعبئة `alternatives` من بنية المدخلات.
2. **الإعدادات المحلية للبيئة (`opts.environmentLocale`):** تفوز بقيمة `source: "environment"` عند عدم تمرير تلميح صريح.
3. **الكشف البنيوي:** يقيّم أنظمة الكتابة غير اللاتينية (`scoreByScript`) وأشكال الرموز البريدية المميزة (`scoreByPostcode`).
4. **الاحتياطي للنظام (`opts.machinePreferences`):** يُطبَّق فقط عند عدم تطابق أي دليل من نظام الكتابة أو الرمز البريدي.

## الصادرات

- `detectLocale(shape, opts?)` — الكاشف المتزامن الأساسي الذي يعيد `LocaleHint`
- `scoreByScript(shape)` — مقيّم مرشحي الإعدادات المحلية استنادًا إلى نظام الكتابة
- `scoreByPostcode(shape)` — مقيّم مرشحي الإعدادات المحلية استنادًا إلى تنسيق الرمز البريدي
- `scoreFallback(shape)` — مقيّم مرشحي الاحتياطي الافتراضي

## ذو صلة

- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — تنتج `computeQueryShape` مدخل `QueryShape`
- [`@mailwoman/kind-classifier`](https://www.npmjs.com/package/@mailwoman/kind-classifier) — يصنف نوع الاستعلام من المدخلات المطبَّعة و`QueryShape`
- [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core) — نوع `LocaleHint` ومنسق خط المعالجة
- [وثائق Mailwoman](https://mailwoman.post)

## الترخيص

مرخص بترخيص مزدوج بموجب `AGPL-3.0-only OR LicenseRef-Commercial`. يُعفي الترخيص التجاري من التزامات مشاركة الشفرة المصدرية في AGPL — راجع [mailwoman.post/license](https://mailwoman.post/license).

</div>
