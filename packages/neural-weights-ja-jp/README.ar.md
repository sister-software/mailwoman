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

# @mailwoman/neural-weights-ja-jp

طبقة أوزان للبيانات فقط للغة اليابانية (`ja-JP`) لمكتبة [Mailwoman](https://mailwoman.post). تضيف بيانات الإكمال التلقائي اليابانية مع مشاركة نموذج ONNX على مستوى المحارف (`model.onnx`) ومفردات المحارف (`char-vocab.json`، دون مقسّم SentencePiece) من `@mailwoman/neural-weights-cjk` عبر `mailwoman.baseWeights`.

## التثبيت

```sh
npm install mailwoman @mailwoman/neural-weights-cjk @mailwoman/neural-weights-ja-jp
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

- **فهرس الإكمال التلقائي الياباني:** `fst-ja-jp.bin` للبحث السريع بالبادئة في أسماء الأماكن اليابانية.
- **البيانات الوصفية والمصدر:** `model-card.json` و`PROVENANCE.json` و`LICENSE.md`.

## الإسناد

تفك طبقة الأوزان هذه الشيفرة عبر الرسم البياني للنموذج على مستوى المحارف `@mailwoman/neural-weights-cjk`. وتنسب بيانات التدريب اليابانية الفضل إلى مساهمي Overture Maps Foundation (https://docs.overturemaps.org/attribution/) وWho's On First (https://whosonfirst.org/docs/licenses/) وموقع National Tax Agency Corporate Number Publication Site (国税庁 法人番号公表サイト). راجع `LICENSE.md` و`PROVENANCE.json` و`@mailwoman/neural-weights-cjk` للاطلاع على إسنادات المصادر الكاملة.

## الترخيص

مرخصة بترخيص مزدوج بموجب `AGPL-3.0-only OR LicenseRef-Commercial`. يُعفي الترخيص التجاري من التزامات مشاركة الشيفرة المصدرية في AGPL — راجع [mailwoman.post/license](https://mailwoman.post/license).

</div>
