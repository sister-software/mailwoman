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

# @mailwoman/postcode

국제 우편번호 구문 검증, 구간(span) 탐지, 부분 자동 완성 검사 및 제로 카피 바이너리 우편번호 리더입니다. 모든 기능은 파일시스템 의존성 없이 문자열 또는 `Uint8Array` 버퍼를 대상으로 메모리 내에서 동작합니다.

## 설치

```sh
npm install @mailwoman/postcode
```

## 빠른 시작

```ts
import { acceptPostcode, countriesFromPostcodeFormat, subregionsForPostcode } from "@mailwoman/postcode"

acceptPostcode("SW1A 1AA", "GB") // true
countriesFromPostcodeFormat("110 00") // ["CZ", "SK", "SE", "GR"]
subregionsForPostcode("35203", "US") // [{ key: "AL", isoid: "AL" }]
```

부분 우편번호 접두사가 유효한 코드로 완성될 수 있는지 확인하거나, 전체 주소 한 줄에서 우편번호 구간을 탐지할 수 있습니다.

```ts
import { canComplete } from "@mailwoman/postcode"
import { findPostcodeSpans } from "@mailwoman/postcode/postal-spans"

canComplete("SW1A", { countries: ["GB"] })
findPostcodeSpans("10 Downing Street, London SW1A 2AA")
```

## 구문, 소속 여부 및 지리

`@mailwoman/postcode`는 서로 다른 세 가지 질문을 명확히 구분합니다.

- **구문(`acceptPostcode`, `hasPostcodeForm`, `countriesFromPostcodeFormat`, `canComplete`):** 전체 또는 부분 값이 특정 국가의 우편번호 문법과 일치하는지 확인합니다(하이픈 없는 미국 ZIP+4 같은 일반 표기 변형 포함). 5자리 숫자와 같은 공통 형식은 일치하는 모든 국가를 반환합니다.
- **소속 여부(`PostcodeBinaryLookup`, `RangePostcodeBinaryLookup`, `PostcodePrefixIndexLookup`):** `Uint8Array` 또는 HTTP 바이트 범위에서 컴팩트한 `PCB1` 정확 일치 바이너리와 `PFX1` 접두사 인덱스를 읽어 JavaScript 해시 테이블을 로드하지 않고도 할당된 코드를 검증합니다.
- **지리(`subregionsForPostcode`, `candidateSystemsForPostcode`, `isUnitGradePostcodeHit`, `areaPostcodeLeadsLocality`):** 접두사를 하위 지역에 매핑하고 측정된 우편번호 세분성 등급(단위 등급 대 구역 등급)을 제공합니다.

## 하위 경로 내보내기

| 하위 경로                                    | 주요 내보내기                                                                                                                                                                                                                |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@mailwoman/postcode`                        | `acceptPostcode`, `hasPostcodeForm`, `canComplete`, `countriesFromPostcodeFormat`, `subregionsForPostcode`, `normalizePostcodeDisplay`, `candidateSystemsForPostcode`, `isUnitGradePostcodeHit`, `areaPostcodeLeadsLocality` |
| `@mailwoman/postcode/postal-spans`           | `findPostcodeSpans`                                                                                                                                                                                                          |
| `@mailwoman/postcode/recognizer/postal`      | `postal` 문법 패밀리, `postalCandidates`, `acceptingCountries`, `splitPrintedPostcode`                                                                                                                                       |
| `@mailwoman/postcode/recognizer/query-shape` | `computeQueryShape` (`structure`와 `postal` 인식기 결합)                                                                                                                                                                     |
| `@mailwoman/postcode/binary-resolver`        | `PostcodeBinaryLookup`, `serializePostcodeBinary`, GB 섹터 집계기                                                                                                                                                            |
| `@mailwoman/postcode/range-binary-resolver`  | `RangePostcodeBinaryLookup`, `httpPostcodeRangeReader`                                                                                                                                                                       |
| `@mailwoman/postcode/prefix`                 | `PostcodePrefixIndexLookup`, `serializePostcodePrefixIndex`                                                                                                                                                                  |

## 관련 패키지

- [`@mailwoman/recognizer`](https://www.npmjs.com/package/@mailwoman/recognizer) — `postal` 및 `computeQueryShape`를 구동하는 WebAssembly 문법 엔진
- [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex) — 국가별 주소 서식 및 우편 테이블
- [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver) — 우편번호 일관성을 적용하는 주소 트리 리졸버
- [Mailwoman 문서](https://mailwoman.post)

## 라이선스

`AGPL-3.0-only OR LicenseRef-Commercial` 이중 라이선스가 적용됩니다. 상업용 라이선스는 AGPL 소스 공개 의무를 면제합니다 — 자세한 내용은 [mailwoman.post/license](https://mailwoman.post/license)를 참고하세요.
