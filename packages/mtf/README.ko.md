<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-1d40bc?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/mtf

SentencePiece unigram 모델과 호환되는 빠른 Rust 기반 WebAssembly 서브워드 토크나이저입니다. 약 80 KB 크기의 컴팩트한 `.wasm` 바이너리를 제공하며 설치 시 네이티브 툴체인이 필요 없고, Node.js, 브라우저, Cloudflare Workers에서 텍스트를 토큰 ID, 피스 문자열, 네이티브 UTF-8 바이트 오프셋으로 인코딩합니다.

## 설치

```sh
npm install @mailwoman/mtf
```

## 빠른 시작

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

## 런타임 동작

- **부수 효과 없는 임포트:** `@mailwoman/mtf`를 임포트해도 I/O나 WebAssembly 컴파일을 수행하지 않습니다. 바이트(`ArrayBuffer` 또는 `Uint8Array`)나 사전 컴파일된 `WebAssembly.Module`로 `MTFRuntime.instantiate()`를 호출하세요(Cloudflare Workers에서는 `@mailwoman/mtf/wasm/mtf.wasm`을 임포트합니다).
- **동기 인코딩 및 디코딩:** 로드된 후 `model.encode(text)`와 `model.decode(ids)`는 동기적으로 실행되며 결과를 WebAssembly 메모리 밖으로 복사하므로 반환된 배열은 여러 호출에 걸쳐 유효하게 유지됩니다.
- **네이티브 UTF-8 바이트 오프셋:** `begins`와 `ends`는 SentencePiece v0.2.2 unigram 분할 및 `nmt_nfkc` 정규화와 일치하는 정확한 입력 문자열의 UTF-8 바이트 범위를 반환합니다.
- **명시적 해제:** `MTFModel`은 `Disposable`을 구현하므로 `using`으로 관리하거나 사용을 마쳤을 때 `model.dispose()`를 호출하여 WebAssembly 메모리를 해제하세요.

## API

| 내보내기                         | 설명                                                                       |
| -------------------------------- | -------------------------------------------------------------------------- |
| `MTFRuntime.instantiate(source)` | 바이트 또는 컴파일된 모듈로부터 WebAssembly 런타임을 인스턴스화합니다      |
| `runtime.loadModel(bytes)`       | 직렬화된 SentencePiece unigram `tokenizer.model`을 `MTFModel`로 로드합니다 |
| `model.encode(text)`             | `{ ids, pieces, begins, ends }`를 반환합니다                               |
| `model.decode(ids)`              | 토큰 ID를 UTF-8 텍스트로 디코딩합니다                                      |
| `model.vocabSize`                | 어휘집 행 수를 반환합니다                                                  |
| `mtfWASMURL()`                   | 모듈 기준으로 패키징된 `wasm/mtf.wasm` URL을 확인합니다                    |

## 관련 패키지

- [`@mailwoman/neural`](https://www.npmjs.com/package/@mailwoman/neural) — `@mailwoman/mtf` 기반 신경망 분류기 런타임
- [`@mailwoman/sentencepiece-wasm`](https://www.npmjs.com/package/@mailwoman/sentencepiece-wasm) — Google SentencePiece C++ WebAssembly 빌드
- [Mailwoman 문서](https://mailwoman.post)

## 라이선스

`AGPL-3.0-only OR LicenseRef-Commercial` 이중 라이선스가 적용됩니다. 상용 라이선스는 AGPL 소스 공개 의무를 면제합니다 — [mailwoman.post/license](https://mailwoman.post/license)를 참조하세요. Rust 코어의 일부는 Google SentencePiece(Apache-2.0) 및 darts-clone(BSD 2-clause)의 코드를 포팅했습니다. 배포된 패키지의 `THIRD_PARTY_NOTICES.md`를 참조하세요.
