<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-1d40bc?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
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
