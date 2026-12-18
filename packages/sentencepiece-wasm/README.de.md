<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-1d40bc?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/sentencepiece-wasm

Google SentencePiece v0.2.2 kompiliert nach WebAssembly mit nativen UTF-8-Byte-Offsets und null Laufzeitabhängigkeiten. Liefern Sie den ESM-Loader und die `.wasm`-Binärdatei überall dort aus, wo Node.js oder Browser laufen.

Für eine kleinere (~80 KB) und schnellere Rust-zu-WebAssembly-Laufzeit, die mit SentencePiece-Unigram-Modellen kompatibel ist, siehe [`@mailwoman/mtf`](https://www.npmjs.com/package/@mailwoman/mtf).

## Installation

```sh
npm install @mailwoman/sentencepiece-wasm
```

## Schnellstart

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

Übergeben Sie rohe `Uint8Array`-Bytes einer `tokenizer.model`-Datei an `loadFromSerializedProto`. Verwenden Sie einen geladenen `SentencePieceProcessor` über Aufrufe hinweg wieder und rufen Sie `delete()` auf, wenn Sie fertig sind, um WebAssembly-Heap-Speicher freizugeben.

## Offsets und Dekodierung

- **UTF-8-Byte-Offsets:** `encodeWithOffsets` gibt `pieces`, `ids`, `begins` und `ends` zurück. Offsets messen UTF-8-Bytes in der Eingabezeichenkette statt UTF-16-Codeeinheiten.
- **Fehlerberichterstattung:** `loadFromSerializedProto` gibt bei Erfolg `""` zurück oder bei einem Fehler eine Fehlermeldung. `encodeWithOffsets` meldet Kodierungsfehler in `result.error`.
- **IDs dekodieren:** Übergeben Sie einen `IntVector` an `decodeIDs` und löschen Sie den Vektor danach:

```ts
const ids = new sp.IntVector()

try {
	for (const id of result.ids) ids.push_back(id)
	console.log(processor.decodeIDs(ids))
} finally {
	ids.delete()
}
```

Der Loader löst `sentencepiece.wasm` neben `sentencepiece.mjs` über `import.meta.url` auf. Bundler können auch direkt auf `@mailwoman/sentencepiece-wasm/sentencepiece.wasm` verweisen.

## Verwandte Pakete

- [`@mailwoman/mtf`](https://www.npmjs.com/package/@mailwoman/mtf) — kompakter Rust-zu-WebAssembly-Subword-Tokenizer
- [`@mailwoman/neural`](https://www.npmjs.com/package/@mailwoman/neural) — neuronaler Adressklassifizierer von Mailwoman
- [Mailwoman-Dokumentation](https://mailwoman.post)

## Lizenz

Doppelt lizenziert unter `AGPL-3.0-only OR LicenseRef-Commercial`. Eine kommerzielle Lizenz befreit von den AGPL-Pflichten zur Quellcode-Weitergabe — siehe [mailwoman.post/license](https://mailwoman.post/license). Upstream Google SentencePiece v0.2.2 ist unter Apache-2.0 lizenziert (siehe `LICENSE.sentencepiece` im veröffentlichten Paket).
