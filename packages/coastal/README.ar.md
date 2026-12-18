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
