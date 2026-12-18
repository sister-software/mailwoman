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

# @mailwoman/neural

بيئة تشغيل مصنّف العناوين العصبي لمشروع [Mailwoman](https://mailwoman.post). تجمع بين ترميز byte-stem أو الكلمات الفرعية (subword)، وقنوات السمات المرنة، وفك الترميز بخوارزمية Viterbi أو شبه ماركوف (semi-Markov)، مع إضافة Rust N-API مسبقة البناء (`neural-infer-node`) وخيار احتياطي مضمّن بلغة Rust يستهدف `wasm32-simd128` لبيئات Node والمتصفحات وCloudflare Workers، بالإضافة إلى دعم اختياري لحزمة `onnxruntime-node` لنماذج المحارف القديمة ونماذج fp32 ونماذج غير المعالج المركزي (non-CPU).

## التثبيت

```sh
npm install @mailwoman/neural @mailwoman/neural-weights-en-us
```

حزمة `onnxruntime-node` اختيارية. تعمل أوزان byte-stem الافتراضية على إضافة Rust N-API المدمجة (مع رجوع تلقائي إلى WebAssembly SIMD). لا تثبّت `onnxruntime-node` إلا إذا كنت تحمّل أوزانًا قديمة على مستوى المحارف (`@mailwoman/neural-weights-cjk`، `ja-jp`، `zh-cn`)، أو نقاط حفظ fp32 غير مكمّمة، أو موفّري تنفيذ خارج المعالج المركزي.

## البدء السريع

حمّل حزمة أوزان مثبّتة وحلّل عنوانًا إلى شجرة `AddressTree` مهيكلة:

```ts
import { NeuralAddressClassifier } from "@mailwoman/neural"

const classifier = await NeuralAddressClassifier.loadFromWeights({ locale: "en-US" })
const tree = await classifier.parse("1600 Amphitheatre Parkway, Mountain View, CA 94043")

console.log(tree.roots)
```

لمسارات الملفات الصريحة مع التحقق الصارم من قنوات بطاقة النموذج، استخدم `createScorer`:

```ts
import { createScorer } from "@mailwoman/neural"

const classifier = await createScorer({
	modelPath: "/path/to/model.onnx",
	tokenizerPath: "/path/to/tokenizer.model",
	modelCardPath: "/path/to/model-card.json",
})

const tree = await classifier.parse("10 Downing Street, London SW1A 2AA")
```

## بيئات التشغيل

- **Node.js (`@mailwoman/neural/native/runner`، `@mailwoman/neural/onnx-runner`):** يُشغّل نماذج byte-stem افتراضيًا عبر إضافة Rust N-API المدمجة `neural-infer-node` (مع رجوع تلقائي إلى WebAssembly SIMD)، أو عبر `onnxruntime-node` الاختيارية للرسوم البيانية القديمة المعتمدة على المحارف وfp32 وغير المعالج المركزي.
- **المتصفحات وCloudflare Workers (`@mailwoman/neural/web/wasm-runner`، `@mailwoman/neural/wasm/source`):** يُشغّل أوزان int8 المحزّمة بصيغة `MWN1` داخل `neural-infer-simd.wasm` مع رجوع قياسي تلقائي (`neural-infer.wasm`). في Cloudflare Workers (`workerd`)، يُحل `@mailwoman/neural/wasm/source` إلى استيراد `.wasm` ثابت.

## التصديرات العامة

| مسار الاستيراد                              | التصديرات الرئيسية                                                                                                                                                                                   |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@mailwoman/neural`                        | `NeuralAddressClassifier`, `ScriptRoutedClassifier`, `createScorer`, `MailwomanTokenizer`, `resolveWeights`, `viterbi`, `softmax`, `buildBIOTransitionMask`, `AnchorInference`, `GazetteerInference` |
| `@mailwoman/neural/onnx-runner`            | `ONNXRunner`                                                                                                                                                                                         |
| `@mailwoman/neural/native/runner`          | `NativeNeuralRunner`                                                                                                                                                                                 |
| `@mailwoman/neural/web/wasm-runner`        | `WebNeuralWASMRunner`                                                                                                                                                                                |
| `@mailwoman/neural/mwn1/format`            | `packMWN1`, `isMWN1Bytes`                                                                                                                                                                            |
| `@mailwoman/neural/latn/packed-string-map` | `PackedStringMap` (جدول سلاسل ثنائي `PSM1` دون نسخ)                                                                                                                                                   |
| `@mailwoman/neural/wasm/source`            | محمّل `.wasm` مخصص لكل بيئة تشغيل (`node` والمتصفح و`workerd`)                                                                                                                                        |

## فرض قنوات بطاقة النموذج

تقرأ الدالة `createScorer` الكتلة `requires` من الملف `model-card.json` وترمي استثناءً إذا تعذّر تزويد قناة سمات مطلوبة. لا تمرّر `overrides` صريحة إلا لتجارب الاستبعاد (ablations) المقصودة.

## حزم ذات صلة

- [`mailwoman`](https://www.npmjs.com/package/mailwoman) — واجهة سطر أوامر كاملة ومحلّل عناوين عالي المستوى
- [`@mailwoman/mtf`](https://www.npmjs.com/package/@mailwoman/mtf) — مقسّم كلمات فرعية محوّل من Rust إلى WebAssembly يستخدمه `MailwomanTokenizer`
- [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core) — منسّق خط المعالجة ومفكّك `AddressTree`
- [وثائق Mailwoman](https://mailwoman.post)

## الترخيص

مرخّص ترخيصًا مزدوجًا بموجب `AGPL-3.0-only OR LicenseRef-Commercial`. يُعفي الترخيص التجاري من التزامات مشاركة الشيفرة المصدرية في AGPL — راجع [mailwoman.post/license](https://mailwoman.post/license).

</div>
