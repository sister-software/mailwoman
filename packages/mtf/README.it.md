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

# @mailwoman/mtf

Un tokenizer di sottoparole veloce compilato da Rust a WebAssembly, compatibile con i modelli unigramma di SentencePiece. Codifica il testo in ID di token, stringhe di piece e offset nativi in byte UTF-8 in Node.js, nei browser e in Cloudflare Workers, con un binario `.wasm` compatto di ~80 KB e senza toolchain nativa richiesta durante l'installazione.

## Installazione

```sh
npm install @mailwoman/mtf
```

## Avvio rapido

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

## Comportamento a runtime

- **Importazione priva di effetti collaterali:** L'importazione di `@mailwoman/mtf` non esegue I/O né compilazione WebAssembly. Chiama `MTFRuntime.instantiate()` con byte (`ArrayBuffer` o `Uint8Array`) oppure un `WebAssembly.Module` precompilato (per Cloudflare Workers, importa `@mailwoman/mtf/wasm/mtf.wasm`).
- **Codifica e decodifica sincrone:** Una volta caricato, `model.encode(text)` e `model.decode(ids)` vengono eseguiti in modo sincrono e copiano i risultati fuori dalla memoria WebAssembly, così gli array restituiti restano validi tra una chiamata e l'altra.
- **Offset nativi in byte UTF-8:** `begins` e `ends` riportano gli intervalli esatti in byte UTF-8 nella stringa di input, corrispondenti alla segmentazione unigramma e alla normalizzazione `nmt_nfkc` di SentencePiece v0.2.2.
- **Rilascio esplicito:** `MTFModel` implementa `Disposable`, quindi gestiscilo con `using` o chiama `model.dispose()` al termine per rilasciare la memoria WebAssembly.

## API

| Export                           | Descrizione                                                                       |
| -------------------------------- | --------------------------------------------------------------------------------- |
| `MTFRuntime.instantiate(source)` | Istanzia il runtime WebAssembly a partire da byte o da un modulo compilato        |
| `runtime.loadModel(bytes)`       | Carica un `tokenizer.model` unigramma SentencePiece serializzato in un `MTFModel` |
| `model.encode(text)`             | Restituisce `{ ids, pieces, begins, ends }`                                       |
| `model.decode(ids)`              | Decodifica gli ID dei token in testo UTF-8                                        |
| `model.vocabSize`                | Restituisce il numero di righe del vocabolario                                    |
| `mtfWASMURL()`                   | Risolve l'URL pacchettizzato `wasm/mtf.wasm` relativo al modulo                   |

## Correlati

- [`@mailwoman/neural`](https://www.npmjs.com/package/@mailwoman/neural) — runtime del classificatore neurale basato su `@mailwoman/mtf`
- [`@mailwoman/sentencepiece-wasm`](https://www.npmjs.com/package/@mailwoman/sentencepiece-wasm) — build WebAssembly di Google SentencePiece in C++
- [Documentazione di Mailwoman](https://mailwoman.post)

## Licenza

Doppia licenza `AGPL-3.0-only OR LicenseRef-Commercial`. La licenza commerciale esonera dagli obblighi AGPL di condivisione del codice sorgente — vedi [mailwoman.post/license](https://mailwoman.post/license). Parti del core Rust eseguono il porting di codice da Google SentencePiece (Apache-2.0) e darts-clone (BSD 2-clause). Vedi `THIRD_PARTY_NOTICES.md` nel pacchetto pubblicato.
