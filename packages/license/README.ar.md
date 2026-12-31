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

# @mailwoman/license

تقييم العمليات التي تسمح بها تراخيص البيانات الجغرافية المكانية التابعة لجهات خارجية، وتلخيص التزامات تعبيرات SPDX، والعمل مع رموز تراخيص منصة Mailwoman ومنح التدريب وبيانات أصل النماذج — مع `zod` كاعتمادية تشغيل وحيدة.

## التثبيت

```sh
npm install @mailwoman/license
```

## البدء السريع

```ts
import { LicenseAction } from "@mailwoman/license/actions"
import { summarizeLicense } from "@mailwoman/license/obligations"
import { evaluateLicense } from "@mailwoman/license/tree"

summarizeLicense("ODbL-1.0 AND CC-BY-4.0").obligations
// ["attribution", "share_alike"]

const verdict = evaluateLicense(
	{ action: LicenseAction.Ingest, offering: null, sources: [{ source: "example", licenseID: "example-license" }] },
	{ licenses: [] }
)
// { verdict: "unknown", sources: [{ problems: ['license "example-license" is not declared in the register'], … }], … }
```

## الوحدات الرئيسية

مرّر سجل المصادر وقرارات التراخيص الخاصة بك إلى أداة التقييم. تفصل المسارات الفرعية قواعد حقوق البيانات عن ترخيص المنتج:

- **حقوق البيانات وSPDX** — `decision` و`operations` و`actions` و`tree` و`obligations` و`expression` و`record` و`policy` و`admission` و`reservation` و`refusals` و`mixed` و`quote` (بما في ذلك `quoteRow()` للتنقيح الآمن للصفوف في السجلات والوثائق).
- **بيانات ترخيص المنتج** — تحدّد `product/token` و`product/trust` و`product/entitlement` و`product/provenance` و`product/agreement` و`product/plans` و`product/expiry` و`product/dates` مفتاح المنصة `mwl1` ومنحة التدريب `mwt1` وسجل الثقة ومخططات أصل البيانات `TRAINING.json`.

ملخصات التراخيص هي أداة مساعدة تقنية ولا تُعدّ استشارة قانونية.

## الترخيص

مرخّص ترخيصًا مزدوجًا بموجب `AGPL-3.0-only OR LicenseRef-Commercial`. يُعفي الترخيص التجاري من التزامات مشاركة الشيفرة المصدرية بموجب AGPL — راجع [mailwoman.post/license](https://mailwoman.post/license).

</div>
