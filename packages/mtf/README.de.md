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

# @mailwoman/mtf

Ein schneller Rust-zu-WebAssembly-Subword-Tokenizer, der mit SentencePiece-Unigram-Modellen kompatibel ist. Er kodiert Text in Token-IDs, Piece-Zeichenketten und native UTF-8-Byte-Offsets in Node.js, Browsern und Cloudflare Workers — mit einer kompakten ~80-KB-`.wasm`-Binärdatei und ohne native Toolchain bei der Installation.

## Installation

```sh
npm install @mailwoman/mtf
```

## Schnellstart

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

## Laufzeitverhalten

- **Import ohne Nebeneffekte:** Das Importieren von `@mailwoman/mtf` führt weder I/O noch eine WebAssembly-Kompilierung aus. Rufen Sie `MTFRuntime.instantiate()` mit Bytes (`ArrayBuffer` oder `Uint8Array`) oder einem vorkompilierten `WebAssembly.Module` auf (für Cloudflare Workers importieren Sie `@mailwoman/mtf/wasm/mtf.wasm`).
- **Synchrones Kodieren und Dekodieren:** Nach dem Laden laufen `model.encode(text)` und `model.decode(ids)` synchron und kopieren die Ergebnisse aus dem WebAssembly-Speicher, sodass zurückgegebene Arrays über Aufrufe hinweg gültig bleiben.
- **Native UTF-8-Byte-Offsets:** `begins` und `ends` liefern exakte UTF-8-Byte-Spannen in der Eingabezeichenkette, passend zur Unigram-Segmentierung und `nmt_nfkc`-Normalisierung von SentencePiece v0.2.2.
- **Explizite Freigabe:** `MTFModel` implementiert `Disposable`. Verwalten Sie das Modell daher mit `using` oder rufen Sie nach Abschluss `model.dispose()` auf, um WebAssembly-Speicher freizugeben.

## API

| Export                           | Beschreibung                                                                      |
| -------------------------------- | --------------------------------------------------------------------------------- |
| `MTFRuntime.instantiate(source)` | Instanziiert die WebAssembly-Laufzeit aus Bytes oder einem kompilierten Modul     |
| `runtime.loadModel(bytes)`       | Lädt ein serialisiertes SentencePiece-Unigram-`tokenizer.model` in ein `MTFModel` |
| `model.encode(text)`             | Gibt `{ ids, pieces, begins, ends }` zurück                                       |
| `model.decode(ids)`              | Dekodiert Token-IDs zurück in UTF-8-Text                                          |
| `model.vocabSize`                | Gibt die Anzahl der Vokabularzeilen zurück                                        |
| `mtfWASMURL()`                   | Löst die paketierte URL `wasm/mtf.wasm` relativ zum Modul auf                     |

## Verwandte Pakete

- [`@mailwoman/neural`](https://www.npmjs.com/package/@mailwoman/neural) — neuronale Klassifizierer-Laufzeit auf Basis von `@mailwoman/mtf`
- [`@mailwoman/sentencepiece-wasm`](https://www.npmjs.com/package/@mailwoman/sentencepiece-wasm) — WebAssembly-Build von Google SentencePiece (C++)
- [Mailwoman-Dokumentation](https://mailwoman.post)

## Lizenz

Doppelt lizenziert unter `AGPL-3.0-only OR LicenseRef-Commercial`. Eine kommerzielle Lizenz befreit von den AGPL-Pflichten zur Quellcode-Weitergabe — siehe [mailwoman.post/license](https://mailwoman.post/license). Teile des Rust-Kerns portieren Code aus Google SentencePiece (Apache-2.0) und darts-clone (BSD 2-clause). Siehe `THIRD_PARTY_NOTICES.md` im veröffentlichten Paket.
