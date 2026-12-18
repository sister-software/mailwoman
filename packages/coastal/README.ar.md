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

# @mailwoman/coastal

استعلم عن خرائط National Coastal Erosion Risk Mapping (NCERM) الصادرة عن Environment Agency لإنجلترا عند أي إحداثيات وفق سيناريو إدارة وأفق زمني وهامش تغير مناخي تختارها. توفر هذه الحزمة قارئ SQLite سريعاً مفهرساً بـ H3، ومسار البناء لقاعدة البيانات `coastal-england.db`.

## التثبيت

```sh
npm install @mailwoman/coastal
```

يتطلب Node.js `^24.22.3 || >=26.13.1`.

## البدء السريع

```ts
import { CoastalErosionLookup, DEFAULT_NCERM_SCENARIO } from "@mailwoman/coastal"

using lookup = new CoastalErosionLookup({
	databasePath: "/path/to/coastal-england.db",
})

const reading = lookup.lookup(50.7433, 0.2003, DEFAULT_NCERM_SCENARIO)

if (reading.kind === "designated") {
	for (const zone of reading.designations) {
		console.log(zone.distanceM, zone.defenceType, zone.policy)
	}
}

const instability = lookup.groundInstabilityAt(50.7433, 0.2003)
```

## القراءات والسيناريوهات

يتطلب كل استعلام مفتاح سيناريو ويُرجع إما `designated` أو `unknown`. تطلق مفاتيح السيناريو غير المعرّفة خطأً حتى لا يظهر أي خطأ إملائي أبداً كنتيجة فارغة.

| النوع        | المعنى                                                                          |
| ------------ | ------------------------------------------------------------------------------- |
| `designated` | يحتوي مضلع تآكل رسمي واحد أو أكثر ضمن السيناريو المطلوب على الإحداثي.            |
| `unknown`    | لا يحتوي أي مضلع تآكل لهذا السيناريو على النقطة. لا تؤكد هذه القراءة الأمان مطلقاً. |

لا تنشر NCERM نطاقاً جغرافياً للمناطق الممسوحة، لذا لا تتضمن هذه الطبقة قراءة `designated_absence`. قد يقع الإحداثي الخارج عن أي مضلع داخل اليابسة أو على امتداد ساحلي غير ممسوح.

يغطي اثنا عشر سيناريوهاً ثلاثة محاور، ومفاتيحها بدون البادئة `NCERM_` (على سبيل المثال `NFI_2055_0CC` أو `SMP_2105_95CC`، مع ضبط `DEFAULT_NCERM_SCENARIO` على `NFI_2055_0CC`):

| المحور         | القيم                                                                                           |
| -------------- | ----------------------------------------------------------------------------------------------- |
| سيناريو الإدارة | `NFI` (دون تدخل مستقبلي) أو `SMP` (مع تنفيذ خطط Shoreline Management Plans)                     |
| الأفق الزمني    | `2055` (المدى المتوسط) أو `2105` (المدى الطويل)                                                 |
| هامش المناخ    | `0CC` (الوضع الحالي)، `70CC` (الشريحة المئوية 70 من UKCP18 RCP8.5)، `95CC` (الشريحة المئوية 95) |

تصف مضلعات عدم استقرار التربة خطراً منفصلاً وتُحفظ في جدول مستقل، ولا يمكن الوصول إليها إلا عبر `groundInstabilityAt(latitude, longitude)`.

## بناء قاعدة البيانات

ثبّت شبكة الإسناد البريطانية OSTN15 مرة واحدة للحفاظ على دقة إعادة الإسقاط من OSGB36 إلى WGS84 على مستوى المتر، ثم ابنِ قاعدة البيانات وتحقق منها مقابل خدمة OGC API Features التابعة لـ Environment Agency باستخدام واجهة سطر الأوامر [`mailwoman`](https://www.npmjs.com/package/mailwoman):

```sh
projsync --area-of-use "United Kingdom"
mailwoman gazetteer build coastal --verify
```

## إسناد البيانات

تُنشر بيانات NCERM لإنجلترا بموجب رخصة Open Government Licence v3.0. يجب أن تتضمن كل إعادة توزيع أو عرض عام للنتائج المستخرجة من `coastal-england.db` هذا الإسناد:

> © Environment Agency copyright and/or database right 2025. All rights reserved.

تنص Environment Agency على أن بيانات NCERM لا يمكنها تقديم تفاصيل للعقارات الفردية ولا تصدر أي إفادة بشأن الفيضانات. تتضمن كل قراءة قيود المنتج الرسمية الصادرة عن الهيئة في `reading.limits`.

## الترخيص

مرخّصة ترخيصاً مزدوجاً بموجب `AGPL-3.0-only OR LicenseRef-Commercial`. يُعفي الترخيص التجاري من التزامات مشاركة الشيفرة المصدرية الخاصة برخصة AGPL — راجع [mailwoman.post/license](https://mailwoman.post/license).

</div>
