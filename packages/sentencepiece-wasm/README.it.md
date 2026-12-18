<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-active.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/sentencepiece-wasm

Google SentencePiece v0.2.2 compilato in WebAssembly con offset nativi in byte UTF-8 e zero dipendenze a runtime. Distribuisci il loader ESM e il binario `.wasm` ovunque vengano eseguiti Node.js o i browser.

Per un runtime Rust-to-WebAssembly più piccolo (~80 KB) e più veloce, compatibile con i modelli unigramma di SentencePiece, consulta [`@mailwoman/mtf`](https://www.npmjs.com/package/@mailwoman/mtf).

## Installazione

```sh
npm install @mailwoman/sentencepiece-wasm
```

## Avvio rapido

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

Passa i byte `Uint8Array` grezzi di un file `tokenizer.model` a `loadFromSerializedProto`. Riutilizza un singolo `SentencePieceProcessor` caricato tra le chiamate e invoca `delete()` al termine per rilasciare la memoria heap di WebAssembly.

## Offset e decodifica

- **Offset in byte UTF-8:** `encodeWithOffsets` restituisce `pieces`, `ids`, `begins` e `ends`. Gli offset misurano byte UTF-8 nella stringa di input anziché unità di codice UTF-16.
- **Segnalazione degli errori:** `loadFromSerializedProto` restituisce `""` in caso di successo oppure un messaggio di errore in caso di fallimento. `encodeWithOffsets` segnala gli errori di codifica in `result.error`.
- **Decodifica degli ID:** Passa un `IntVector` a `decodeIDs` ed elimina il vettore subito dopo:

```ts
const ids = new sp.IntVector()

try {
	for (const id of result.ids) ids.push_back(id)
	console.log(processor.decodeIDs(ids))
} finally {
	ids.delete()
}
```

Il loader risolve `sentencepiece.wasm` accanto a `sentencepiece.mjs` tramite `import.meta.url`. I bundler possono anche fare riferimento diretto a `@mailwoman/sentencepiece-wasm/sentencepiece.wasm`.

## Correlati

- [`@mailwoman/mtf`](https://www.npmjs.com/package/@mailwoman/mtf) — tokenizer compatto di sottoparole da Rust a WebAssembly
- [`@mailwoman/neural`](https://www.npmjs.com/package/@mailwoman/neural) — classificatore neurale di indirizzi Mailwoman
- [Documentazione di Mailwoman](https://mailwoman.post)

## Licenza

Doppia licenza `AGPL-3.0-only OR LicenseRef-Commercial`. La licenza commerciale esonera dagli obblighi AGPL di condivisione del codice sorgente — vedi [mailwoman.post/license](https://mailwoman.post/license). Google SentencePiece v0.2.2 upstream è concesso in licenza Apache-2.0 (vedi `LICENSE.sentencepiece` nel pacchetto pubblicato).
