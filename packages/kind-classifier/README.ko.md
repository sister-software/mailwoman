<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-active.svg" alt="한국어"></a>
</p>

# @mailwoman/kind-classifier

전체 주소 파싱을 실행하기 전에 지리적 입력을 쿼리 유형별로 분류합니다. 구조화된 주소, 단독 우편번호, 단독 지역명, 교차로, 사서함, 랜드마크, 검색 의도를 순위가 매겨진 대안과 함께 식별합니다.

## 설치

```sh
npm install @mailwoman/kind-classifier @mailwoman/normalize @mailwoman/postcode
```

## 빠른 시작

```ts
import { classifyKindSync } from "@mailwoman/kind-classifier"
import { normalize } from "@mailwoman/normalize"
import { computeQueryShape } from "@mailwoman/postcode/recognizer/query-shape"

const input = normalize("1600 Amphitheatre Pkwy, Mountain View, CA 94043")
const shape = computeQueryShape(input)
const result = classifyKindSync(input, shape)

console.log(result.kind, result.confidence) // "structured_address"
console.log(result.alternatives)
```

## 쿼리 유형

| 유형                                    | 예시                                                                      |
| --------------------------------------- | ------------------------------------------------------------------------- |
| `structured_address`                    | `"1600 Amphitheatre Pkwy, Mountain View, CA 94043"`                       |
| `postcode_only`                         | `"94043"` 또는 `"SW1A 1AA"`                                               |
| `locality_only`                         | `"Mountain View"`                                                         |
| `intersection`                          | `"Market St & Van Ness Ave"`                                              |
| `po_box`                                | `"PO Box 12345"`                                                          |
| `landmark`                              | `"Eiffel Tower"`                                                          |
| `near_me`, `route_pair`, `bare_toponym` | 공간 및 내비게이션 의도 마커                                              |
| `poi_query`, `poi_category`             | `createKindClassifier`에 `poiLexicon`을 전달한 경우의 관심 지점(POI) 쿼리 |
| `vague`                                 | 구조적 신호가 낮은 비정형 텍스트                                          |

## API

- `classifyKindSync(input, shape)` — `QueryKindResult`(`kind`, `confidence`, `alternatives`, `intentMarkers`)를 반환하는 동기 순수 분류기입니다.
- `classifyKind(input, shape, locale?)` — `@mailwoman/core`의 `RuntimePipelineStages` 인터페이스에 맞는 비동기 변형입니다.
- `createKindClassifier({ poiLexicon })` — 사전을 번들링하지 않고 주입된 POI 구문 조회를 사용해 `poi_query`와 `poi_category`까지 함께 점수화하는 분류기를 생성합니다.
- 사용자 정의 구성을 위해 개별 스코어러(`scoreStructuredAddress`, `scorePostcodeOnly`, `scoreLocalityOnly`, `scoreIntersection`, `scorePoBox`, `scoreLandmark`, `scoreVenueLandmark`, `scoreVague`, `scoreNearMe`, `scoreRoutePair`, `scoreBareToponym`)와 `deriveIntentMarkers`가 내보내집니다.

## 관련 패키지

- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — `computeQueryShape`가 분류에 필요한 구조적 특징을 제공합니다
- [`@mailwoman/locale-hint`](https://www.npmjs.com/package/@mailwoman/locale-hint) — 쿼리 로캘을 감지합니다
- [`@mailwoman/phrase-grouper`](https://www.npmjs.com/package/@mailwoman/phrase-grouper) — 후보 구문 구간을 제안합니다
- [Mailwoman 문서](https://mailwoman.post)

## 라이선스

`AGPL-3.0-only OR LicenseRef-Commercial` 이중 라이선스가 적용됩니다. 상용 라이선스는 AGPL 소스 공개 의무를 면제합니다 — [mailwoman.post/license](https://mailwoman.post/license)를 참조하세요.
