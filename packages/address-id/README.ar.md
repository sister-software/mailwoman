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

# @mailwoman/address-id

تحويل أي عنوان مُطبّع ومُرمز جغرافياً إلى مفتاح أساسي مستقر معنون بالمحتوى يمكنك استخدام `GROUP BY` أو `JOIN ON` عليه مباشرةً. يُنتج سجلان للمكان نفسه المفتاح ذاته دون سجل مركزي أو مولّد تسلسلات أو تمرير مطابقة تقريبية.

## التثبيت

```sh
npm install @mailwoman/address-id
```

## البدء السريع

```ts
import { createPostalAddressConcordance, createPostalAddressID, parsePostalAddressID } from "@mailwoman/address-id"

const id = createPostalAddressID({
	address: "10 Rue de Rivoli, 75001 Paris",
	coordinate: { latitude: 48.8566, longitude: 2.3522 },
	country: "FR",
})
// "fr.891fb466257ffff.…"

const concordance = createPostalAddressConcordance({
	address: "100 Congress Ave, Austin, TX 78701",
	coordinate: { latitude: 30.2672, longitude: -97.7431 },
	country: "US",
	region: "TX",
	externalID: "nad-uuid-1234",
	externalSource: "usgov-nad",
})

parsePostalAddressID(concordance.id)
// { country: "us", region: "tx", state: "tx", cell: "89489e34677ffff", hash: "…" }
```

## صيغة المفتاح

تأخذ المفاتيح الشكل `<cc>[-<region>].<H3-cell>.<hash>` (أو `<state>.<H3-cell>.<hash>` عند حذف `country`):

- **بادئة النطاق** — رمز دولة ISO 3166-1 alpha-2 مع تقسيم فرعي اختياري (`fr`، `us-tx`، `jp-13`)، مرتّبة لمسح النطاقات.
- **خلية H3** — سداسي بدقة 9 (طول ضلع ~174 متراً) يمتص التفاوتات الطفيفة في الإحداثيات بين أدوات الترميز الجغرافي.
- **تجزئة المحتوى** — بادئة SHA-256 بطول 64 بت للعنوان الذي جرى توحيد صيغته عبر [`@mailwoman/normalize`](https://www.npmjs.com/package/@mailwoman/normalize)، بحيث تعطي الفروق في حالة الأحرف وعلامات الترقيم التجزئة نفسها.

اقرن `createPostalAddressID` مع [`@mailwoman/match`](https://www.npmjs.com/package/@mailwoman/match) عندما تحتاج أيضاً إلى مطابقة تقريبية عبر سجلات تحتوي على أخطاء إملائية أو بيانات جزئية.

## الترخيص

مرخّص ترخيصاً مزدوجاً بموجب `AGPL-3.0-only OR LicenseRef-Commercial`. يُعفي الترخيص التجاري من التزامات مشاركة الشيفرة المصدرية في AGPL — راجع [mailwoman.post/license](https://mailwoman.post/license).

</div>
