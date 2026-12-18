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

# @mailwoman/activity-lexicon

ربط عبارات البحث اليومية مثل `"pick up a prescription"` بمفاهيم نشاط مستقرة مثل `obtain_medication`، مع نطاق الإعدادات المحلية ومصدر قابل للتحقق. يُشحن كل إدخال بعد تدقيقه مقابل سجله المصدري، بحيث يظل التعرّف متوقعًا عبر المناطق.

## التثبيت

```sh
npm install @mailwoman/activity-lexicon
```

## بداية سريعة

```ts
import { normalizeActivityPhrase, readActivityLexicon, resolveActivityPhraseLocale } from "@mailwoman/activity-lexicon"

const lexicon = await readActivityLexicon()
const query = normalizeActivityPhrase("Pick Up A Prescription")

const match = lexicon.phrases.find(
	(entry) => normalizeActivityPhrase(entry.phrase) === query && resolveActivityPhraseLocale(entry, "en-US")
)
// { phrase: "pick up a prescription", activity: "obtain_medication", … }
```

## واجهات البرمجة المضمّنة

- `readActivityLexicon()` تحمّل المعجم المدمج وتدققه، وترفض الإدخالات التي تفتقر إلى شهادة قابلة للتحقق.
- `normalizeActivityPhrase(phrase)` تطبّق تطبيع NFKC، ودمج المسافات البيضاء، والتحويل إلى أحرف صغيرة لبحث متسق.
- `resolveActivityPhraseLocale(entry, locale)` تطابق قيود الإعدادات المحلية الخاصة بإدخال معين مع وسم BCP 47.
- `auditActivityLexicon(lexicon)` تتحقق من صلاحية ملفات المعجم المخصصة أو الموسّعة قبل تحميلها في وقت التشغيل.

تغطي هذه الحزمة التعرّف على العبارات فقط. أما أنواع المنشآت التي تتيح نشاطًا معينًا في كل دولة فتوجد في [`@mailwoman/geographic-model`](https://www.npmjs.com/package/@mailwoman/geographic-model)، وتوجد أسماء الأماكن في [`@mailwoman/poi-taxonomy`](https://www.npmjs.com/package/@mailwoman/poi-taxonomy).

## الترخيص

مرخص بترخيص مزدوج بموجب `AGPL-3.0-only OR LicenseRef-Commercial`. يُعفي الترخيص التجاري من التزامات مشاركة الشفرة المصدرية في AGPL — راجع [mailwoman.post/license](https://mailwoman.post/license).

</div>
