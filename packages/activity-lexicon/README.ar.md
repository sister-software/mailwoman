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
