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

# @mailwoman/zoning

استعلم عن خطط تقسيم المناطق المعتمدة من السلطات المحلية في أيرلندا عند أي إحداثيات. توفر هذه الحزمة قارئ SQLite مفهرسًا بـ H3 وخط أنابيب بناء محلي لقاعدة البيانات `zoning-ireland.db`، وتعيد رمز المنطقة القانوني الحرفي لكل سلطة، وجدول المطابقة الوطني Generalised Zoning Type، والبيانات الوصفية للخطة وفترة صلاحيتها.

## التثبيت

```sh
npm install @mailwoman/zoning
```

يتطلب Node.js `^24.22.3 || >=26.13.1`.

## البدء السريع

```ts
import { ZoningLookup } from "@mailwoman/zoning"

using lookup = new ZoningLookup({
	databasePath: "/path/to/zoning-ireland.db",
})

const reading = lookup.lookup(53.3498, -6.2603)

if (reading.kind === "designated") {
	for (const zone of reading.designations) {
		console.log(zone.jurisdiction.name, zone.localCode, zone.crosswalk?.code, zone.plan.validTo)
	}
}
```

## الإمكانات

- **قراءات قائمة على الوجود فقط (`designated` مقابل `unknown`):** تعيد `designated` عندما يحتوي مضلع واحد أو أكثر من الخطط المعتمدة على النقطة، أو `unknown` خلاف ذلك. لا يعني غياب مضلع أبدًا أن الأرض غير مصنفة ضمن تقسيم المناطق؛ فقط المضلع المصنف صراحةً على أنه غير مقسم يضبط `unzoned: true`.
- **رموز محلية حرفية ومطابقات لكل مضلع:** تحافظ على الرمز القانوني `localCode` لكل سلطة محلية إلى جانب الرمز العام الوطني `IE-GZT` (`crosswalk`)، لأن رمزًا محليًا واحدًا قد يطابق عدة أنواع عامة عبر مضلعات مختلفة.
- **بيانات وصفية كاملة للخطط والتداخلات:** تعيد كل مضلع متداخل عندما تتراكب Local Area Plan فوق Development Plan، مع `plan.level` (`DP` و`LAP` و`SDZ`) و`validFrom` و`validTo` و`currentPlan`.
- **التغطية في أنحاء أيرلندا:** تمثّل 30 من أصل 31 سلطة محلية في جمهورية أيرلندا من تصدير MyPlan.ie الوطني (لا يشمل التصدير المنشور Donegal County Council).

## بناء قاعدة البيانات

أنشئ وتحقق من `zoning-ireland.db` محليًا باستخدام أداة سطر الأوامر [`mailwoman`](https://www.npmjs.com/package/mailwoman):

```sh
# Build the national layer from the published MyPlan.ie export
mailwoman gazetteer build zoning

# Verify against the Department's live feature service
mailwoman gazetteer build zoning --verify
```

## ترخيص البيانات وإسنادها

توزّع حزمة npm هذه الشفرة البرمجية فقط. قواعد البيانات المبنية `zoning-ireland.db` مخصصة **للبناء المحلي فقط** (`tier: build-local`، `license: NOASSERTION`) ولا يُعاد توزيعها لأن الإشعارات المنشورة في MyPlan.ie و`data.gov.ie` تشير إلى حقوق نشر لطرف ثالث (`© Tailte Éireann. All rights reserved. License No. 2023/OSi_NMA_073`).

توضح Department of Housing, Local Government and Heritage أن بيانات Generalised Zoning Types ليست تعريفات قانونية لتقسيم المناطق النظامي للسلطات المحلية. تحقّق دائمًا من حدود تقسيم المناطق الملزمة مباشرةً لدى السلطة المحلية المختصة.

## الترخيص

مرخّص ترخيصًا مزدوجًا بموجب `AGPL-3.0-only OR LicenseRef-Commercial`. يُعفي الترخيص التجاري من التزامات مشاركة الشفرة المصدرية في AGPL — راجع [mailwoman.post/license](https://mailwoman.post/license).

</div>
