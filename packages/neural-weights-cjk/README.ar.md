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

# @mailwoman/neural-weights-cjk

أوزان عصبية أساسية على مستوى الأحرف لمحلل العناوين [Mailwoman](https://mailwoman.post) تغطي أنظمة الكتابة اليابانية والكورية والصينية التقليدية (تايوان) والصينية المبسطة ضمن نموذج واحد. تستخدم هذه الحزمة المخصصة للبيانات فقط مفردات أحرف Unicode مباشرة دون مُجزّئ SentencePiece، وتعمل كحزمة الأوزان الأساسية لكل من `@mailwoman/neural-weights-ja-jp` و`@mailwoman/neural-weights-zh-cn`.

## التثبيت

يتعامل النموذج العالمي الافتراضي `@mailwoman/neural-weights-en-us` من نوع byte-stem بالفعل مع أنظمة كتابة CJK بشكل أصلي على بيئة التشغيل المدمجة بلغة Rust دون الحاجة إلى `onnxruntime-node`. لا تثبّت حزمة الأوزان القديمة هذه على مستوى الأحرف مع التبعية النظيرة الاختيارية `onnxruntime-node` إلا عندما تستهدف صراحةً الرسم البياني المستقل لأحرف CJK:

```sh
npm install mailwoman @mailwoman/neural-weights-cjk onnxruntime-node
```

## الاستخدام

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser({ locale: "ja-JP" })
const { tree } = await parser.parse("東京都千代田区丸の内1丁目9-1")
console.log(decodeAsJSON(tree))
```

```sh
mailwoman parse "東京都千代田区丸の内1丁目9-1" --locale ja-JP
```

## محتويات هذه الحزمة

- **نموذج ONNX على مستوى الأحرف:** `model.onnx`، مشترك بين تحليل اليابانية والكورية والصينية دون مدخلات قنوات خارجية.
- **مفردات الأحرف:** `char-vocab.json`، يربط نقاط ترميز Unicode مباشرة دون مُجزّئ SentencePiece.
- **البيانات الوصفية والمصدر:** `model-card.json` و`PROVENANCE.json` و`LICENSE.md`.

## الإسناد

تتضمن بيانات التدريب لهذا النموذج سجلات عامة للعناوين والتقسيمات الإدارية:

- **اليابان:** بيانات العناوين © Overture Maps Foundation contributors (https://docs.overturemaps.org/attribution/)، والأسماء الإدارية من Who's On First (https://whosonfirst.org/docs/licenses/)، وبيانات الأرقام المؤسسية من National Tax Agency Corporate Number Publication Site (国税庁 法人番号公表サイト).
- **كوريا الجنوبية:** بيانات عناوين أسماء الشوارع (도로명주소, 주소DB) وبيانات التصاريح المحلية (지방행정인허가데이터) من Ministry of the Interior and Safety (행정안전부)، مرخصة بموجب Korea Open Government License Type 1 (공공누리 제1유형).
- **تايوان:** بيانات العناوين © Overture Maps Foundation contributors من OpenAddresses بموجب Open Government Data License, Taiwan, v1.0 (政府資料開放授權條款－第1版): New Taipei City Government Civil Affairs Bureau, Taichung City Government Civil Affairs Bureau, Kaohsiung City Government Civil Affairs Bureau, Taipei City Government Civil Affairs Bureau, Taoyuan City Government Civil Affairs Bureau, Tainan City Government Civil Affairs Bureau, Changhua County Government Civil Affairs Office, Pingtung County Government, Yunlin County Government, Hsinchu County Civil Affairs Office, Miaoli Civil Affairs Office, Hsinchu City Civil Affairs Office, Keelung City Government Civil Affairs Bureau, Penghu County Government, and Kinmen County Civil Affairs Office. بيانات سجل الشركات صادرة عن Ministry of Economic Affairs, Administration for Commerce Development (經濟部商業發展署).

راجع `LICENSE.md` و`PROVENANCE.json` في هذه الحزمة للاطلاع على تفاصيل المصادر الكاملة.

## الترخيص

مرخصة بترخيص مزدوج بموجب `AGPL-3.0-only OR LicenseRef-Commercial`. يُعفي الترخيص التجاري من التزامات مشاركة الشفرة المصدرية في AGPL — راجع [mailwoman.post/license](https://mailwoman.post/license).

</div>
