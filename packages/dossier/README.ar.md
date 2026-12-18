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

# @mailwoman/dossier

جمّع ملفات مبانٍ قابلة للتدقيق ومحددة بنقطة زمنية من سجلات الممتلكات وقراءات الطبقات المكانية وإقرارات توفر مزوّدي الخدمة. يستشهد كل استنتاج بالسجلات المصدرية التي تدعمه، وتظهر كل فجوة بوصفها سؤالًا غير محسوم صراحةً مقترنًا بالسجل المطلوب لحسمه.

## التثبيت

```sh
npm install @mailwoman/dossier
```

يتطلب Node.js `^24.22.3 || >=26.13.1`.

## البداية السريعة

```ts
import { buildDossier, renderReport, reportLines, validateRecords, type DossierRecords } from "@mailwoman/dossier"

const records: DossierRecords = {
	sources: [
		{
			id: "permit-2025",
			publisher: "City Buildings Department",
			title: "Building permit",
			url: null,
			observedAt: "2025-05-10",
			availableAt: "2025-05-12",
			retrievedAt: "2026-01-15",
		},
	],
	entities: [
		{
			id: "building:harbor-house",
			kind: "building",
			label: "Harbor House",
			externalIDs: [],
		},
	],
	aliases: [],
	containment: [],
	claims: [],
	counts: [],
	events: [],
	relations: [],
	windows: [],
	availability: [],
	readings: [],
	filings: [],
}

const issues = validateRecords(records)
const dossier = buildDossier(records, { asOf: "2025-06-30" })
const lines = reportLines(dossier)
const markdown = renderReport(dossier)
```

## الإمكانات

- **قبول صارم وفق `asOf`:** يقبل السجلات بصرامة وفق تاريخ `availableAt` الخاص بالمصدر، بحيث لا يسرّب الملف التاريخي أبدًا معلومات نُشرت بعد تاريخ القطع.
- **التحقق المسبق (`validateRecords`):** يكتشف المراجع المعلّقة للكيانات أو المصادر أو الادعاءات، والمعرّفات المكررة، وتواريخ ISO غير الصالحة، والإحداثيات الخارجة عن النطاق قبل بناء الملف، مع إبراز تواريخ التوفر المفقودة أو المصادر غير المصرح بها كتحذيرات.
- **الادعاءات الموثّقة بالمصادر والاشتقاقات:** يتتبع الادعاءات المرصودة والمشتقة والمستنتجة عبر ثمانية محاور مستقلة، ولا يقبل الادعاءات المشتقة إلا عندما يكون كل ادعاء متطلب مسبقًا مقبولًا.
- **التحديد المكاني وقراءات الطبقات:** يُلحق قراءات الطبقات المكانية عبر موضوع مبنى صريح أو عضوية نطاق مقبولة (`census-block:<GEOID>` أو خلية H3 أو رمز بريدي)، مع إدراج القراءات غير المطابقة تحت `unplaced`.
- **تحليل استثناءات قابلية تقديم الخدمة (`explainCheck`):** يميّز بين حالات الغياب الممسوحة وحالات المجهول `source_present`، ويبني فرضيات مهيكلة (`identity`، `access`، `capacity`، `installation`، `route`) مع الأدلة الداعمة والمتعارضة والمفقودة.
- **تقارير موثّقة بالاستشهادات (`reportLines`، `renderReport`):** يُصدر سجلات أسطر مصنّفة بالأنواع (`conclusion`، `absence`، `question`، `guidance`، `derivation`، `source`) إلى جانب مستند Markdown مطابق يستشهد فيه كل استنتاج بمصادره المقبولة.

## الترخيص

ترخيص مزدوج بموجب `AGPL-3.0-only OR LicenseRef-Commercial`. يُعفي الترخيص التجاري من التزامات مشاركة الشيفرة المصدرية في AGPL — راجع [mailwoman.post/license](https://mailwoman.post/license).

</div>
