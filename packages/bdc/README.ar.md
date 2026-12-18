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

# @mailwoman/bdc

استعلم عن إفصاحات التوفر في FCC Broadband Data Collection (BDC) حسب الكتلة التعدادية أو خلية H3، وافحص فئات سرعة المزوّدين، واربط سجلات الإفصاح بأدلة مادية على البنية التحتية للاتصالات.

## التثبيت

```sh
npm install @mailwoman/bdc
```

يتطلب Node.js `^24.22.3 || >=26.13.1`.

## البدء السريع

```ts
import { BroadbandTechnologyCode, filingLandscape, pluckBroadbandTechnologyCategoryFromCode } from "@mailwoman/bdc"
import { DatabaseClient } from "@mailwoman/sqlite/client"

using db = new DatabaseClient("/path/to/bdc.db", { readOnly: true })

const landscape = await filingLandscape(db, {
	geoids: ["360470504012000"],
})

console.log(landscape.vintage, landscape.surveyed_block_count, landscape.filings)
console.log(pluckBroadbandTechnologyCategoryFromCode(BroadbandTechnologyCode.OpticalCarrierFiber)) // "FIBER"
```

## القدرات

- **ملخص إفصاحات الكتل (`filingLandscape` و`geoidCellResolver`):** يلخّص أعداد الكتل المميّزة لكل مزوّد حسب رمز التقنية وفئة سرعة التنزيل (`under-25`، `25-100`، `100-1000`، `gigabit`) مع إبقاء الكتل المشمولة بالمسح منفصلة عن المناطق غير المشمولة بالمسح.
- **أدلة ادعاءات النطاق العريض (`plausibilityCheck` و`nearestInfrastructure`):** يجمع بين ملخصات إفصاحات BDC وأقرب k نقطة اهتمام لبنية الاتصالات التحتية (`telecom_exchange`، `telecom_cabinet`، `data_center`، `tower_comms`)، ويُرجع امتناعاً عند عدم توفر بيانات المسح.
- **التكامل مع Dossier (`bdcLayerReadings` و`bdcTechnologyLayer`):** يحوّل إفصاحات الكابل والألياف على مستوى الكتلة إلى قراءات طبقة مؤرّخة لحزمة [`@mailwoman/dossier`](https://www.npmjs.com/package/@mailwoman/dossier).
- **تقنيات FCC ذات أنواع محددة:** يصدّر `BroadbandTechnologyCode` و`BroadbandTechnologyCategory` ودوال مساعدة للاستعلام عن الفئات تغطي رموز DSL والكابل والألياف واللاسلكي الثابت والأقمار الصناعية.
- **حزمة SDK لبناء قاعدة البيانات (`@mailwoman/bdc/sdk/*`):** تجلب وتحلل وتستوعب ملفات CSV الخاصة بتوفر FCC في طبقة SQLite مغلقة باسم `bdc.db` مفهرسة بمعرّفات GEOID للكتل التعدادية المكونة من 15 رقماً وخلايا H3.

## حدود CostQuest Fabric

تُرخَّص قاعدة بيانات FCC BDC Fabric (التي تربط قيَم `location_id` لمواقع Broadband Serviceable Location بنقاط أسطح المباني وقطع الأراضي) من قِبل CostQuest Associates. لا تستوعب هذه الحزمة ولا توزّع ولا تشتق أي بيانات من Fabric إطلاقاً. يبقى كل `location_id` مخزّن مفتاح ربط مبهماً يمكن للمستخدمين المرخّص لهم باستخدام Fabric ربطه بنسختهم الخاصة، بينما تعمل جميع الفهرسة المكانية المدمجة على دقة الكتلة التعدادية وخلية H3.

## إسناد البيانات

إفصاحات التوفر العامة لـ FCC Broadband Data Collection هي أعمال صادرة عن حكومة الولايات المتحدة (Federal Communications Commission).

## الترخيص

مرخّصة ترخيصاً مزدوجاً بموجب `AGPL-3.0-only OR LicenseRef-Commercial`. يُعفي الترخيص التجاري من التزامات مشاركة الشيفرة المصدرية الخاصة برخصة AGPL — راجع [mailwoman.post/license](https://mailwoman.post/license).

</div>
