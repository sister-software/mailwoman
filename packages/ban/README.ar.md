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

# @mailwoman/ban

أضف دقة نقاط العناوين على مستوى المبنى في جميع أنحاء فرنسا من السجل الرسمي Base Adresse Nationale (BAN). توفر هذه الحزمة قارئ مستخلصات SQLite لمُرمِّز المواقع الجغرافية في Mailwoman، بالإضافة إلى SDK لاستيعاب البيانات بالتدفق يبني قواعد بيانات وطنية من ملفات CSV الحكومية المفتوحة.

## التثبيت

```sh
npm install @mailwoman/ban
```

يتطلب Node.js `^24.22.3 || >=26.13.1`.

## البدء السريع

```ts
import { BANRegionDatabaseProvider } from "@mailwoman/ban"
import { PathBuilder } from "path-ts"

const dataRoot = new PathBuilder("/path/to/mailwoman-data")
using provider = await BANRegionDatabaseProvider.create(dataRoot)

const { addressPoints } = provider.for("FR")
```

استدعِ `BANRegionDatabaseProvider.create(dataRoot)` مرة واحدة عند بدء التشغيل حتى يفحص المزوِّد المستخلصات المخزنة على القرص بشكل غير متزامن ويستجيب لـ `provider.for(country)` بشكل متزامن أثناء الترميز الجغرافي.

## التغطية والقدرات

- **تغطية فرنسية وطنية:** تغطي فرنسا الحضرية (`FR`) وأقاليمها الخمسة فيما وراء البحار (`GP`، `MQ`، `GF`، `RE`، `YT`) من نحو 26 مليون سجل رسمي في BAN.
- **مستويات المباني والشوارع:** تفتح `address-points-fr.db` للاستعلام الدقيق بأرقام المباني، واختيارياً `street-centroids-fr.db` للاستعلامات الخاصة بالشوارع فقط.
- **مفاتيح شوارع متوافقة مع الإعدادات المحلية:** تُصدِّر `banExtractCountryFor` و`streetLocaleForBANCountry` و`supportedBANCountries` لضمان تطابق التطبيع بين البناء والاستعلام.
- **حزمة SDK لاستيعاب CSV:** تعالج `@mailwoman/ban/sdk/*` ملفات `adresses-<dept>.csv` و`.csv.gz` المفصولة بفاصلة منقوطة سطراً بسطر عبر التدفق دون أدوات قواعد بيانات خارجية، مع الحفاظ على أسماء `lieu-dit` وإغلاق قاعدة البيانات الناتجة للقراءة فقط.

## الحصول على ملفات مصدر BAN

نزِّل أحدث ملفات CSV لكل إقليم باستخدام واجهة سطر الأوامر [`mailwoman`](https://www.npmjs.com/package/mailwoman):

```sh
mailwoman corpus fetch ban
```

تُحفظ قواعد البيانات المبنية بجانب المعجم الجغرافي لـ Mailwoman ضمن `$MAILWOMAN_DATA_ROOT/db/ban/` وتُقدَّم في الأولوية على مستخلصات OpenStreetMap المجتمعية أثناء المطابقة.

## إسناد البيانات

توزِّع حزمة npm هذه الشيفرة فقط ولا تحتوي على أي بيانات من BAN. تُنشر بيانات BAN من قبل الحكومة الفرنسية (`adresse.data.gouv.fr`) بموجب رخصة **Licence Ouverte / Open Licence 2.0 (Etalab)**، التي تتيح إعادة الاستخدام التجاري وغير التجاري دون التزامات المشاركة بالمثل. اعرض هذا الإسناد عند تقديم نتائج مستخرجة من قاعدة بيانات BAN:

> © les contributeurs de la Base Adresse Nationale (adresse.data.gouv.fr)

## الترخيص

مرخّصة ترخيصاً مزدوجاً بموجب `AGPL-3.0-only OR LicenseRef-Commercial`. يُعفي الترخيص التجاري من التزامات مشاركة الشيفرة المصدرية الخاصة برخصة AGPL — راجع [mailwoman.post/license](https://mailwoman.post/license).

</div>
