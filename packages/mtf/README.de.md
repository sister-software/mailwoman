<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-active.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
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
