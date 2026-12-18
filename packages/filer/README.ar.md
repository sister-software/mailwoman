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

# @mailwoman/filer

تحليل وربط مقدّمي بيانات النطاق العريض والاتصالات في الولايات المتحدة عبر أرقام تسجيل FCC Registration Numbers (FRNs) ومعرّفات مقدّمي Form 499 ومعرّفات مزوّدي BDC والمجموعات القابضة للشركات اعتبارًا من أي تاريخ.

## التثبيت

```sh
npm install @mailwoman/filer
```

يتطلب Node.js `^24.22.3 || >=26.13.1`.

## البدء السريع

```ts
import { familyRollup, filerLookup, toFRN, type FilerDatabase } from "@mailwoman/filer"
import { DatabaseClient } from "@mailwoman/sqlite/client"

using db = new DatabaseClient<FilerDatabase>("/path/to/filer.db", { readOnly: true })

const frn = toFRN("0001753557")

if (frn) {
	const result = await filerLookup(db, { frn, asOf: "2026-01-01" })
	console.log(result.identifiers, result.cluster, result.families)

	const families = await familyRollup(db, { nodeID: result.node.node_id, asOf: "2026-01-01" })
	console.log(families)
}
```

## الإمكانات

- **البحث عبر المعرّفات (`filerLookup`):** يستعلم بمطابقة دقيقة عن `frn` أو `form499ID` أو `bdcProviderID`، ويعيد المعرّفات المرتبطة بالكيان نفسه وأحدث السمات والمجموعات الموثّقة ومعرّف `primary_frn` المشتق.
- **الفصل بين الروابط الموثّقة والمستنتجة:** يُبقي علاقات الكيان الواحد الرسمية الواردة من FCC Form 499 وBDC منفصلة تمامًا عن الروابط المستنتجة من مطابقة الأسماء أو SEC Exhibit 21 (`inferred_links`) دون الخلط بينهما أبدًا.
- **النطاق الزمني عبر `asOf`:** يقيّم فترات الصلاحية نصف المفتوحة (`valid_from` إلى `valid_to`) على كل حافة وعضوية بحيث تعيد عمليات البحث بناء الرسم البياني الدقيق لمقدّمي البيانات الساري في أي تاريخ سابق.
- **تجميعات العائلات المؤسسية (`familyRollup`):** يفحص علاقات الشركات القابضة والأم والتابعة والإدارية بصورة مستقلة عن تجمّعات الكيانات، مع الحفاظ على كل اسم عرض مصدري وعدد الأعضاء المميزين.
- **أدوات FRN المميّزة النوع (`toFRN`، `isFRN`، `pickPrimaryFRN`):** يتحقق من أرقام FCC Registration Numbers المكوّنة من 10 أرقام ويضيف الأصفار البادئة عند الحاجة، ويختار رقم FRN أساسيًا من إيداعات Form 499 الحديثة.
- **حزمة تطوير بناء قاعدة البيانات (`@mailwoman/filer/sdk/*`):** تستوعب سجلات مقدّمي FCC Form 499 وقوائم مزوّدي BDC وإفصاحات SEC Exhibit 21 في قاعدة بيانات SQLite مرجعية مختومة ومتتبَّعة المصدر باسم `filer.db`.

## إسناد البيانات

تأتي السجلات المصدرية من الإيداعات الحكومية الأمريكية العامة المنشورة بواسطة Federal Communications Commission (Form 499 Filer Database وBroadband Data Collection Provider List) وUS Securities and Exchange Commission (EDGAR Exhibit 21).

## الترخيص

ترخيص مزدوج بموجب `AGPL-3.0-only OR LicenseRef-Commercial`. يُلغي الترخيص التجاري التزامات مشاركة الشيفرة المصدرية في AGPL — راجع [mailwoman.post/license](https://mailwoman.post/license).

</div>
