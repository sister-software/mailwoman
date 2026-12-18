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

# @mailwoman/sentencepiece-wasm

مكتبة Google SentencePiece v0.2.2 مُجمّعة إلى WebAssembly مع إزاحات بايت UTF-8 أصلية ودون أي تبعيات في وقت التشغيل. انشر محمّل ESM والملف الثنائي `.wasm` أينما يعمل Node.js أو المتصفحات.

لبيئة تشغيل أصغر (~80 كيلوبايت) وأسرع مترجمة من Rust إلى WebAssembly ومتوافقة مع نماذج unigram من SentencePiece، راجع [`@mailwoman/mtf`](https://www.npmjs.com/package/@mailwoman/mtf).

## التثبيت

```sh
npm install @mailwoman/sentencepiece-wasm
```

## البدء السريع

```ts
import createSentencePiece from "@mailwoman/sentencepiece-wasm"

const sp = await createSentencePiece()
const processor = new sp.SentencePieceProcessor()

try {
	const status = processor.loadFromSerializedProto(modelBytes)
	if (status) throw new Error(status)

	const result = processor.encodeWithOffsets("1600 Amphitheatre Parkway")
	if (result.error) throw new Error(result.error)

	console.log(result.pieces, result.ids, result.begins, result.ends)
} finally {
	processor.delete()
}
```

مرّر بايتات `Uint8Array` الخام لملف `tokenizer.model` إلى `loadFromSerializedProto`. أعد استخدام مثيل واحد محمّل من `SentencePieceProcessor` عبر الاستدعاءات، واستدعِ `delete()` عند الانتهاء لتحرير ذاكرة كومة WebAssembly.

## الإزاحات وفك الترميز

- **إزاحات بايت UTF-8:** تُرجع `encodeWithOffsets` القيم `pieces` و`ids` و`begins` و`ends`. تقيس الإزاحات بايتات UTF-8 في سلسلة الإدخال بدلًا من وحدات شيفرة UTF-16.
- **الإبلاغ عن الأخطاء:** تُرجع `loadFromSerializedProto` القيمة `""` عند النجاح أو رسالة خطأ عند الفشل. وتُبلّغ `encodeWithOffsets` عن إخفاقات الترميز في `result.error`.
- **فك ترميز المعرّفات:** مرّر `IntVector` إلى `decodeIDs` واحذف المتجه بعد ذلك:

```ts
const ids = new sp.IntVector()

try {
	for (const id of result.ids) ids.push_back(id)
	console.log(processor.decodeIDs(ids))
} finally {
	ids.delete()
}
```

يحدد المحمّل موقع `sentencepiece.wasm` بجوار `sentencepiece.mjs` عبر `import.meta.url`. ويمكن لأدوات التجميع أيضًا الإشارة مباشرة إلى `@mailwoman/sentencepiece-wasm/sentencepiece.wasm`.

## روابط ذات صلة

- [`@mailwoman/mtf`](https://www.npmjs.com/package/@mailwoman/mtf) — مقطّع نصوص مدمج إلى أجزاء كلمات من Rust إلى WebAssembly
- [`@mailwoman/neural`](https://www.npmjs.com/package/@mailwoman/neural) — مصنّف العناوين العصبي من Mailwoman
- [توثيق Mailwoman](https://mailwoman.post)

## الترخيص

مرخّص ترخيصًا مزدوجًا بموجب `AGPL-3.0-only OR LicenseRef-Commercial`. يُعفي الترخيص التجاري من التزامات مشاركة الشيفرة المصدرية في AGPL — راجع [mailwoman.post/license](https://mailwoman.post/license). يخضع المشروع الأصلي Google SentencePiece v0.2.2 لترخيص Apache-2.0 (راجع `LICENSE.sentencepiece` في الحزمة المنشورة).

</div>
