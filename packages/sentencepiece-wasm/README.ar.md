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
