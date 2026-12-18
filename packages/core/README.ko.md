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

# @mailwoman/core

[Mailwoman](https://mailwoman.post) 주소 파서의 런타임 핵심 패키지입니다. 단계별 파이프라인 코디네이터, BIO-트리 디코더, 직렬화기, 토큰화 기본 요소 및 데이터 루트 경로 해석 기능을 제공합니다.

대부분의 애플리케이션은 최상위 [`mailwoman`](https://www.npmjs.com/package/mailwoman) 패키지를 직접 설치합니다. 사용자 지정 파싱 파이프라인을 구성하거나 디코딩된 `AddressTree` 값을 다루는 도구를 만들 때 `@mailwoman/core`를 사용하세요.

## 설치

```sh
npm install @mailwoman/core
```

## 빠른 시작

레이블이 지정된 BIO 토큰을 구조화된 `AddressTree`로 디코딩하고 JSON으로 직렬화합니다.

```ts
import { buildAddressTree, decodeAsJSON } from "@mailwoman/core/decoder"

const tree = buildAddressTree("1600 Amphitheatre Pkwy, Mountain View, CA 94043", [
	{ piece: "1600", label: "B-house_number", start: 0, end: 4, confidence: 0.99 },
	{ piece: "Amphitheatre", label: "B-street", start: 5, end: 17, confidence: 0.98 },
	{ piece: "Pkwy", label: "I-street", start: 18, end: 22, confidence: 0.97 },
	{ piece: "Mountain", label: "B-locality", start: 24, end: 32, confidence: 0.99 },
	{ piece: "View", label: "I-locality", start: 33, end: 37, confidence: 0.99 },
	{ piece: "CA", label: "B-region", start: 39, end: 41, confidence: 0.99 },
	{ piece: "94043", label: "B-postcode", start: 42, end: 47, confidence: 0.99 },
])

console.log(decodeAsJSON(tree))
```

`runPipeline`으로 자체 런타임 단계를 조합합니다.

```ts
import { runPipeline } from "@mailwoman/core/pipeline"
import { normalize } from "@mailwoman/normalize"

const result = await runPipeline("1600 Amphitheatre Pkwy, Mountain View, CA 94043", {
	normalize,
})

console.log(result.normalized.normalized, result.timing)
```

## 하위 경로 내보내기

| 하위 경로                      | 용도                                                                                                    |
| ------------------------------ | ------------------------------------------------------------------------------------------------------- |
| `@mailwoman/core/pipeline`     | `runPipeline`, 단계 실행기, `RequestContext`, 오류 추적 및 파이프라인 타입                              |
| `@mailwoman/core/decoder`      | `buildAddressTree`, `decodeAsJSON`, `decodeAsTuples`, `decodeAsXML`, `createCalibrator`, `validateTree` |
| `@mailwoman/core/tokenization` | `Span`, `Graph`, `TextFragment` 및 스팬 정규화 헬퍼                                                     |
| `@mailwoman/core/resolver`     | `ResolverBackend`, `ResolveOpts`, `ResolvedPlace` 및 장소 ID 코덱                                       |
| `@mailwoman/core/data-root`    | 데이터, 캐시 및 임시 루트용 환경 인식 경로 빌더                                                         |
| `@mailwoman/core/layers`       | 공간 레이어 매니페스트 스키마 및 출처 헬퍼                                                              |
| `@mailwoman/core/types`        | `Classification`, `ClassificationsMatchMap` 및 공유 매핑 타입                                           |

## 데이터 루트

`@mailwoman/core/data-root`는 빌드, 캐시 및 스냅샷이 서로 격리되도록 데이터를 네 개의 루트로 분리합니다.

| 종류        | 환경 변수              | 역할                                                 |
| ----------- | ---------------------- | ---------------------------------------------------- |
| 임시        | `MAILWOMAN_TEMP_ROOT`  | 임시 빌드 스테이징 파일                              |
| 현재 소스   | `MAILWOMAN_CACHE_ROOT` | 다시 가져올 수 있는 업스트림 소스 및 다운로드 캐시   |
| 스냅샷 소스 | `MAILWOMAN_DATA_ROOT`  | `snapshots/` 아래의 날짜별 읽기 전용 업스트림 스냅샷 |
| 빌드 산출물 | `MAILWOMAN_DATA_ROOT`  | 재현 가능한 지명 사전, 주소 및 코퍼스 산출물         |

## 관련 패키지

- [`mailwoman`](https://www.npmjs.com/package/mailwoman) — 전체 CLI 및 고수준 파서 API
- [`@mailwoman/normalize`](https://www.npmjs.com/package/@mailwoman/normalize) — 결정론적 입력 정규화
- [`@mailwoman/neural`](https://www.npmjs.com/package/@mailwoman/neural) — Node, 브라우저 및 Workers용 신경망 분류기 런타임
- [Mailwoman 문서](https://mailwoman.post)

## 라이선스

`AGPL-3.0-only OR LicenseRef-Commercial` 이중 라이선스입니다. 상용 라이선스는 AGPL 소스 공개 의무를 면제합니다 — 자세한 내용은 [mailwoman.post/license](https://mailwoman.post/license)를 참고하세요.
