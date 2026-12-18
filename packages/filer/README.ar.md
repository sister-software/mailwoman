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
