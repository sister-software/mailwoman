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
