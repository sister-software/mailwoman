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

# @mailwoman/recognizer

자유 텍스트 안에서 구조화된 지리 형식을 인식하는 선언적 WebAssembly 문법 엔진입니다. 컴파일된 오토마타와 타입이 지정되고 검증된 페이로드를 통해 좌표, 그리드 코드, 장소 식별자, 고속도로 노선, 구조적 필드, 쿼리 의도를 탐지합니다.

애플리케이션에 필요한 문법 패밀리만 가져와 번들 크기를 작게 유지할 수 있습니다. 별도 설정 없이 첫 호출부터 동기적으로 인식하며, Cloudflare Workers(`workerd`)에서는 정적 `.wasm` 가져오기로 자동 해석됩니다.

## 설치

```sh
npm install @mailwoman/recognizer
```

## 빠른 시작

```ts
import { createRecognizer } from "@mailwoman/recognizer"
import { coordinates } from "@mailwoman/recognizer/coordinates"
import { spatial } from "@mailwoman/recognizer/spatial"

const recognizer = createRecognizer([coordinates, spatial])
const { recognitions } = recognizer.recognize("37.7749, -122.4194")

for (const match of recognitions) {
	if (match.validation.status === "validated") {
		console.log(match.kind, match.validation.payload)
	}
}
```

## 문법 패밀리

각 패밀리는 컴파일된 오토마타와 TypeScript 페이로드 선언을 포함해 자체 하위 경로 내보내기로 제공됩니다.

| 하위 경로                           | 인식 대상                                                                                               |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `@mailwoman/recognizer/coordinates` | 십진 좌표 쌍, DMS 쌍, 레이블이 붙은 쌍, `geo:` URI 및 지도 좌표 세그먼트                                |
| `@mailwoman/recognizer/spatial`     | Open Location Codes(Plus Codes), DIGIPIN, Japan Ouranos Spatial ID v1.2 및 GeoJSON 객체                 |
| `@mailwoman/recognizer/identifiers` | H3 셀 인덱스, 접두사 포함 지오해시, Who's On First ID, Census GEOID 및 GNIS 참조                        |
| `@mailwoman/recognizer/route`       | 9개 주소 체계에 걸친 국가별 고속도로 및 노선 지정자                                                     |
| `@mailwoman/recognizer/structure`   | 문자 클래스, 문자 체계 구성, 토큰 클래스, 세그먼트 및 지역 약어                                         |
| `@mailwoman/recognizer/intent`      | 공간 결합 표현(`coffee near me`), 장소 수식어, 도로 출구 및 실행 가능성 의도(WASM 없는 순수 TypeScript) |

## 초기화 및 추적

- **설정 없는 기본 동작:** `@mailwoman/recognizer`를 가져오는 시점에는 WebAssembly 작업이 실행되지 않습니다. 첫 `recognize()` 호출 시 내장 엔진이 동기적으로 인스턴스화됩니다.
- **명시적 사전 로드(`init`):** 바이너리를 비동기적으로 미리 로드하거나 동기 컴파일이 제한된 환경에서 사용자 지정 `WebAssembly.Module`을 제공하려면 `await init()`을 호출하세요.
- **진단 및 접두사 확인:** `recognize()`에 `{ trace: true }`를 전달하여 오토마톤 단계와 검증 거부 내역을 검사하거나, `prefixStatus()`를 호출해 부분 일치를 테스트할 수 있습니다.

## 관련 패키지

- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — 국제 우편번호 문법 패밀리 및 `computeQueryShape`
- [`@mailwoman/spatial`](https://www.npmjs.com/package/@mailwoman/spatial) — 이 인식 결과를 기반으로 구축된 좌표 연산 및 그리드 디코더
- [Mailwoman 문서](https://mailwoman.post)

## 라이선스

`AGPL-3.0-only OR LicenseRef-Commercial` 이중 라이선스가 적용됩니다. 상용 라이선스를 통해 AGPL 소스 코드 공개 의무를 면제받을 수 있습니다 — [mailwoman.post/license](https://mailwoman.post/license)를 참조하세요.
