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
