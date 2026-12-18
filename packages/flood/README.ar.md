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

# @mailwoman/flood

الاستعلام عن تصنيفات خريطة الفيضانات للتخطيط (Flood Map for Planning) الصادرة عن وكالة البيئة (Environment Agency) لإنجلترا بدقة تصل إلى مستوى المبنى. توفّر هذه الحزمة قارئ SQLite سريعاً مفهرساً بتقنية H3 فوق المضلعات الرسمية غير المبسّطة، إلى جانب مسار البناء لقاعدة البيانات `flood.db`.

## التثبيت

```sh
npm install @mailwoman/flood
```

يتطلب Node.js `^24.22.3 || >=26.13.1`.

## البدء السريع

```ts
import { FloodZoneLookup } from "@mailwoman/flood"

using lookup = new FloodZoneLookup({
	databasePath: "/path/to/flood.db",
})

const reading = lookup.lookup(51.5007, -0.1246)
console.log(reading.kind, reading.zoneCode, reading.definition?.label)
```

## القراءات

يفصل القارئ بصرامة بين المناطق المصنّفة والغياب المصنّف والأراضي غير المشمولة بالخريطة:

| النوع                | المعنى                                                                                          |
| -------------------- | ----------------------------------------------------------------------------------------------- |
| `designated`         | تُسند وكالة البيئة التصنيف `FZ2` أو `FZ3` عند هذا الإحداثي، بعد التحقق مقابل الحلقات غير المبسّطة. |
| `designated_absence` | تقع النقطة داخل النطاق المرسوم لإنجلترا خارج `FZ2` و`FZ3` (منطقة الفيضانات 1 — Flood Zone 1).    |
| `unknown`            | تقع النقطة خارج نطاق تغطية إنجلترا (مثل ويلز أو اسكتلندا أو أيرلندا الشمالية).                  |

كل قراءة هي إفادة حول خريطة الجهة المختصة وليست تقييماً فردياً لمخاطر عقار بعينه. ولا تقدّم Flood Zone 1 أي إفادة بشأن المياه السطحية أو المياه الجوفية أو أعطال الصرف الصحي أو المخاطر المتبقية خلف حواجز الفيضانات. وتتضمّن كل قراءة القيود المعلنة من الجهة المختصة ضمن `reading.limits`.

## بناء قاعدة البيانات

ثبّت شبكة الإسناد الجيوديسي البريطانية OSTN15 مرة واحدة للحفاظ على دقة إعادة الإسقاط من OSGB36 إلى WGS84 على مستوى المتر، ثم ابنِ قاعدة البيانات وتحقّق منها مقابل خدمة OGC API Features التابعة لوكالة البيئة باستخدام واجهة سطر الأوامر [`mailwoman`](https://www.npmjs.com/package/mailwoman):

```sh
projsync --area-of-use "United Kingdom"
mailwoman gazetteer build flood --verify
```

## نسب البيانات

تُنشر بيانات Flood Map for Planning وحدود إنجلترا الصادرة عن Office for National Statistics بموجب رخصة Open Government Licence v3.0. يجب أن يتضمن كل إعادة توزيع أو عرض عام لنتائج `flood.db` كلاً من الإسنادين التاليين:

> © Environment Agency copyright and/or database right 2025. All rights reserved.

> Contains National Statistics data © Crown copyright and database right 2025. Contains OS data © Crown copyright and database right 2025.

## الترخيص

مرخّص ترخيصاً مزدوجاً بموجب `AGPL-3.0-only OR LicenseRef-Commercial`. يُعفي الترخيص التجاري من التزامات مشاركة الشيفرة المصدرية في AGPL — راجع [mailwoman.post/license](https://mailwoman.post/license).

</div>
