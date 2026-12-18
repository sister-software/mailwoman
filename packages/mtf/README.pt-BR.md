<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-1d40bc?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/mtf

Um tokenizador de subpalavras rápido compilado de Rust para WebAssembly, compatível com modelos unigrama do SentencePiece. Ele codifica texto em IDs de tokens, strings de peças e deslocamentos nativos de bytes UTF-8 no Node.js, em navegadores e em Cloudflare Workers, com um binário `.wasm` compacto de ~80 KB e sem necessidade de toolchain nativa na instalação.

## Instalação

```sh
npm install @mailwoman/mtf
```

## Início rápido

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

## Comportamento em tempo de execução

- **Importação sem efeitos colaterais:** Importar `@mailwoman/mtf` não executa E/S nem compilação WebAssembly. Chame `MTFRuntime.instantiate()` com bytes (`ArrayBuffer` ou `Uint8Array`) ou um `WebAssembly.Module` pré-compilado (para Cloudflare Workers, importe `@mailwoman/mtf/wasm/mtf.wasm`).
- **Codificação e decodificação síncronas:** Depois de carregado, `model.encode(text)` e `model.decode(ids)` são executados de forma síncrona e copiam os resultados para fora da memória WebAssembly, mantendo os arrays retornados válidos entre chamadas.
- **Deslocamentos nativos de bytes UTF-8:** `begins` e `ends` informam intervalos exatos de bytes UTF-8 na string de entrada, correspondendo à segmentação unigrama e à normalização `nmt_nfkc` do SentencePiece v0.2.2.
- **Liberação explícita:** `MTFModel` implementa `Disposable`; gerencie-o com `using` ou chame `model.dispose()` ao concluir para liberar a memória WebAssembly.

## API

| Exportação                       | Descrição                                                                        |
| -------------------------------- | -------------------------------------------------------------------------------- |
| `MTFRuntime.instantiate(source)` | Instancia o runtime WebAssembly a partir de bytes ou de um módulo compilado      |
| `runtime.loadModel(bytes)`       | Carrega um `tokenizer.model` unigrama serializado do SentencePiece em `MTFModel` |
| `model.encode(text)`             | Retorna `{ ids, pieces, begins, ends }`                                          |
| `model.decode(ids)`              | Decodifica IDs de tokens de volta para texto UTF-8                               |
| `model.vocabSize`                | Retorna a contagem de linhas do vocabulário                                      |
| `mtfWASMURL()`                   | Resolve a URL empacotada `wasm/mtf.wasm` relativa ao módulo                      |

## Relacionados

- [`@mailwoman/neural`](https://www.npmjs.com/package/@mailwoman/neural) — runtime de classificador neural alimentado por `@mailwoman/mtf`
- [`@mailwoman/sentencepiece-wasm`](https://www.npmjs.com/package/@mailwoman/sentencepiece-wasm) — compilação WebAssembly do Google SentencePiece em C++
- [Documentação do Mailwoman](https://mailwoman.post)

## Licença

Licenciamento duplo sob `AGPL-3.0-only OR LicenseRef-Commercial`. O licenciamento comercial dispensa as obrigações de compartilhamento de código-fonte da AGPL — veja [mailwoman.post/license](https://mailwoman.post/license). Partes do núcleo em Rust portam código do Google SentencePiece (Apache-2.0) e darts-clone (BSD 2-clause). Veja `THIRD_PARTY_NOTICES.md` no pacote publicado.
