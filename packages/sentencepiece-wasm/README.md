<p align="center">
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/sentencepiece-wasm/README.md"><img src="https://img.shields.io/badge/lang-English-1d40bc?style=flat-square" alt="English"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/sentencepiece-wasm/README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/sentencepiece-wasm/README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/sentencepiece-wasm/README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/sentencepiece-wasm/README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/sentencepiece-wasm/README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/sentencepiece-wasm/README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/sentencepiece-wasm/README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/sentencepiece-wasm/README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/sentencepiece-wasm/README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/sentencepiece-wasm/README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/sentencepiece-wasm

Google SentencePiece v0.2.2 compiled to WebAssembly with native UTF-8 byte offsets and zero runtime dependencies. Ship the ESM loader and `.wasm` binary anywhere Node.js or browsers run.

For a smaller (~80 KB) and faster Rust-to-WebAssembly runtime compatible with SentencePiece unigram models, see [`@mailwoman/mtf`](https://www.npmjs.com/package/@mailwoman/mtf).

## Install

```sh
npm install @mailwoman/sentencepiece-wasm
```

## Quick start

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

Pass raw `Uint8Array` bytes of a `tokenizer.model` file to `loadFromSerializedProto`. Reuse one loaded `SentencePieceProcessor` across calls and call `delete()` when you're done to release WebAssembly heap memory.

## Offsets and decoding

- **UTF-8 byte offsets:** `encodeWithOffsets` returns `pieces`, `ids`, `begins`, and `ends`. Offsets measure UTF-8 bytes in the input string rather than UTF-16 code units.
- **Error reporting:** `loadFromSerializedProto` returns `""` on success or an error message on failure. `encodeWithOffsets` reports encoding failures in `result.error`.
- **Decode IDs:** Pass an `IntVector` to `decodeIDs` and delete the vector afterwards:

```ts
const ids = new sp.IntVector()

try {
	for (const id of result.ids) ids.push_back(id)
	console.log(processor.decodeIDs(ids))
} finally {
	ids.delete()
}
```

The loader resolves `sentencepiece.wasm` beside `sentencepiece.mjs` through `import.meta.url`. Bundlers can also reference `@mailwoman/sentencepiece-wasm/sentencepiece.wasm` directly.

## Related

- [`@mailwoman/mtf`](https://www.npmjs.com/package/@mailwoman/mtf) — compact Rust-to-WebAssembly subword tokenizer
- [`@mailwoman/neural`](https://www.npmjs.com/package/@mailwoman/neural) — Mailwoman neural address classifier
- [Mailwoman documentation](https://mailwoman.post)

## License

Dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`. Commercial licensing waives AGPL source-sharing obligations — see [mailwoman.post/license](https://mailwoman.post/license). Upstream Google SentencePiece v0.2.2 is licensed under Apache-2.0 (see `LICENSE.sentencepiece` in the published package).
