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
