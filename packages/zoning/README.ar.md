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
