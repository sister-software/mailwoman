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

# @mailwoman/neural

[Mailwoman](https://mailwoman.post)용 신경망 주소 분류기 런타임입니다. byte-stem 또는 서브워드 인코딩, 소프트 피처 채널, Viterbi 또는 세미 마르코프 디코딩을 사전 빌드된 Rust N-API 애드온(`neural-infer-node`)과 Node, 브라우저, Cloudflare Workers용 내장 Rust `wasm32-simd128` 폴백과 결합하며, 레거시 문자 단위, fp32 및 비-CPU 모델을 위한 선택적 `onnxruntime-node` 지원을 제공합니다.

## 설치

```sh
npm install @mailwoman/neural @mailwoman/neural-weights-en-us
```

`onnxruntime-node`는 선택 사항입니다. 기본 byte-stem 가중치는 번들된 Rust N-API 애드온(WebAssembly SIMD 자동 폴백 포함)에서 실행됩니다. 레거시 문자 단위 가중치(`@mailwoman/neural-weights-cjk`, `ja-jp`, `zh-cn`), 양자화되지 않은 fp32 체크포인트 또는 비-CPU 실행 공급자를 불러올 때만 `onnxruntime-node`를 설치하세요.

## 빠른 시작

설치된 가중치 번들을 불러와 주소를 구조화된 `AddressTree`로 파싱합니다.

```ts
import { NeuralAddressClassifier } from "@mailwoman/neural"

const classifier = await NeuralAddressClassifier.loadFromWeights({ locale: "en-US" })
const tree = await classifier.parse("1600 Amphitheatre Parkway, Mountain View, CA 94043")

console.log(tree.roots)
```

엄격한 모델 카드 채널 검증과 함께 아티팩트 경로를 명시적으로 지정하려면 `createScorer`를 사용하세요.

```ts
import { createScorer } from "@mailwoman/neural"

const classifier = await createScorer({
	modelPath: "/path/to/model.onnx",
	tokenizerPath: "/path/to/tokenizer.model",
	modelCardPath: "/path/to/model-card.json",
})

const tree = await classifier.parse("10 Downing Street, London SW1A 2AA")
```

## 런타임

- **Node.js (`@mailwoman/neural/native/runner`, `@mailwoman/neural/onnx-runner`):** 기본적으로 번들된 `neural-infer-node` Rust N-API 애드온(WebAssembly SIMD 자동 폴백 포함)을 통해 byte-stem 모델을 실행하거나, 레거시 문자 단위, fp32 및 비-CPU 그래프에 대해 선택적 `onnxruntime-node`를 사용합니다.
- **브라우저 및 Cloudflare Workers (`@mailwoman/neural/web/wasm-runner`, `@mailwoman/neural/wasm/source`):** 패킹된 `MWN1` int8 가중치를 `neural-infer-simd.wasm`에서 실행하며 자동 스칼라 폴백(`neural-infer.wasm`)을 지원합니다. Cloudflare Workers(`workerd`)에서는 `@mailwoman/neural/wasm/source`가 정적 `.wasm` 임포트로 해석됩니다.

## 공개 내보내기

| 임포트 경로                                | 주요 내보내기                                                                                                                                                                                        |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@mailwoman/neural`                        | `NeuralAddressClassifier`, `ScriptRoutedClassifier`, `createScorer`, `MailwomanTokenizer`, `resolveWeights`, `viterbi`, `softmax`, `buildBIOTransitionMask`, `AnchorInference`, `GazetteerInference` |
| `@mailwoman/neural/onnx-runner`            | `ONNXRunner`                                                                                                                                                                                         |
| `@mailwoman/neural/native/runner`          | `NativeNeuralRunner`                                                                                                                                                                                 |
| `@mailwoman/neural/web/wasm-runner`        | `WebNeuralWASMRunner`                                                                                                                                                                                |
| `@mailwoman/neural/mwn1/format`            | `packMWN1`, `isMWN1Bytes`                                                                                                                                                                            |
| `@mailwoman/neural/latn/packed-string-map` | `PackedStringMap` (제로 카피 `PSM1` 바이너리 문자열 테이블)                                                                                                                                          |
| `@mailwoman/neural/wasm/source`            | 런타임별 `.wasm` 로더 (`node`, 브라우저 및 `workerd`)                                                                                                                                                |

## 모델 카드 채널 강제 검증

`createScorer`는 `model-card.json`의 `requires` 블록을 읽고 필수 피처 채널을 공급할 수 없으면 오류를 발생시킵니다. 의도적인 제거 실험(ablation)인 경우에만 명시적인 `overrides`를 전달하세요.

## 관련 패키지

- [`mailwoman`](https://www.npmjs.com/package/mailwoman) — 전체 CLI 및 고수준 주소 파서
- [`@mailwoman/mtf`](https://www.npmjs.com/package/@mailwoman/mtf) — `MailwomanTokenizer`가 사용하는 Rust-to-WebAssembly 서브워드 토크나이저
- [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core) — 파이프라인 코디네이터 및 `AddressTree` 디코더
- [Mailwoman 문서](https://mailwoman.post)

## 라이선스

`AGPL-3.0-only OR LicenseRef-Commercial` 이중 라이선스로 제공됩니다. 상용 라이선스는 AGPL 소스 공개 의무를 면제합니다 — 자세한 내용은 [mailwoman.post/license](https://mailwoman.post/license)를 참고하세요.
