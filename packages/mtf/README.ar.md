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

# @mailwoman/mtf

مقطّع نصوص إلى أجزاء كلمات (subword tokenizer) سريع مترجم من Rust إلى WebAssembly ومتوافق مع نماذج unigram من SentencePiece. يقوم بترميز النص إلى معرفات رموز وسلاسل أجزاء وإزاحات بايت UTF-8 أصلية في Node.js والمتصفحات وCloudflare Workers، بملف ثنائي `.wasm` مدمج بحجم يقارب 80 كيلوبايت ودون الحاجة إلى سلسلة أدوات أصلية عند التثبيت.

## التثبيت

```sh
npm install @mailwoman/mtf
```

## البدء السريع

```ts
import { readFile } from "node:fs/promises"

import { MTFRuntime, mtfWASMURL } from "@mailwoman/mtf"

const wasmBytes = new Uint8Array(await readFile(mtfWASMURL()))
const modelBytes = new Uint8Array(await readFile("/path/to/tokenizer.model"))

const runtime = await MTFRuntime.instantiate(wasmBytes)
using model = runtime.loadModel(modelBytes)

const { ids, pieces, begins, ends } = model.encode("10 Downing Street, London SW1A 2AA")
console.log(pieces, model.decode(ids))
```

## سلوك وقت التشغيل

- **استيراد خالٍ من الآثار الجانبية:** لا يُجري استيراد `@mailwoman/mtf` أي عمليات إدخال/إخراج أو تجميع WebAssembly. استدعِ `MTFRuntime.instantiate()` مع البايتات (`ArrayBuffer` أو `Uint8Array`) أو وحدة `WebAssembly.Module` مُجمّعة مسبقًا (بالنسبة إلى Cloudflare Workers، استورد `@mailwoman/mtf/wasm/mtf.wasm`).
- **ترميز وفك ترميز متزامنان:** بعد التحميل، يعمل كل من `model.encode(text)` و`model.decode(ids)` بشكل متزامن وينسخان النتائج خارج ذاكرة WebAssembly بحيث تبقى المصفوفات المُرجَعة صالحة عبر الاستدعاءات.
- **إزاحات بايت UTF-8 أصلية:** تُرجع `begins` و`ends` نطاقات بايت UTF-8 دقيقة داخل سلسلة الإدخال، بما يطابق تجزئة unigram وتطبيع `nmt_nfkc` في SentencePiece v0.2.2.
- **تحرير صريح للذاكرة:** ينفّذ `MTFModel` الواجهة `Disposable`، لذا أدِره باستخدام `using` أو استدعِ `model.dispose()` عند الانتهاء لتحرير ذاكرة WebAssembly.

## واجهة برمجة التطبيقات (API)

| التصدير                          | الوصف                                                                           |
| -------------------------------- | ------------------------------------------------------------------------------- |
| `MTFRuntime.instantiate(source)` | يُنشئ بيئة تشغيل WebAssembly من البايتات أو من وحدة مُجمّعة                        |
| `runtime.loadModel(bytes)`       | يحمّل ملف `tokenizer.model` متسلسلًا لنموذج unigram من SentencePiece في `MTFModel` |
| `model.encode(text)`             | يُرجع `{ ids, pieces, begins, ends }`                                            |
| `model.decode(ids)`              | يفك ترميز معرفات الرموز لإعادتها إلى نص UTF-8                                    |
| `model.vocabSize`                | يُرجع عدد صفوف المفردات                                                          |
| `mtfWASMURL()`                   | يحدد عنوان URL المضمّن للملف `wasm/mtf.wasm` نسبةً إلى الوحدة                     |

## روابط ذات صلة

- [`@mailwoman/neural`](https://www.npmjs.com/package/@mailwoman/neural) — بيئة تشغيل المصنّف العصبي المدعومة بـ `@mailwoman/mtf`
- [`@mailwoman/sentencepiece-wasm`](https://www.npmjs.com/package/@mailwoman/sentencepiece-wasm) — بناء WebAssembly لمكتبة Google SentencePiece بلغة C++
- [توثيق Mailwoman](https://mailwoman.post)

## الترخيص

مرخّص ترخيصًا مزدوجًا بموجب `AGPL-3.0-only OR LicenseRef-Commercial`. يُعفي الترخيص التجاري من التزامات مشاركة الشيفرة المصدرية في AGPL — راجع [mailwoman.post/license](https://mailwoman.post/license). تنقل أجزاء من نواة Rust شيفرة من Google SentencePiece (Apache-2.0) وdarts-clone (BSD 2-clause). راجع `THIRD_PARTY_NOTICES.md` في الحزمة المنشورة.

</div>
