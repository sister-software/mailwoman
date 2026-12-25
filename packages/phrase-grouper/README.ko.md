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

# @mailwoman/phrase-grouper

보편적인 구조적 단서를 사용해 자유 형식 주소 입력에서 일관된 구(phrase) 경계를 탐지합니다. 지명 사전 없이도 도로명, 지역명, 우편번호, 행정구역 약어, 번지, 장소에 대한 순위가 매겨진 `PhraseProposal` 후보를 생성합니다.

## 설치

```sh
npm install @mailwoman/phrase-grouper @mailwoman/normalize @mailwoman/postcode
```

## 빠른 시작

```ts
import { normalize } from "@mailwoman/normalize"
import { groupPhrasesSync } from "@mailwoman/phrase-grouper"
import { computeQueryShape } from "@mailwoman/postcode/recognizer/query-shape"

const input = normalize("1600 Amphitheatre Parkway, Mountain View, CA 94043")
const proposals = groupPhrasesSync(input, computeQueryShape(input))

for (const proposal of proposals.slice(0, 4)) {
	console.log(proposal.kindHypothesis, proposal.span.body, proposal.confidence)
}
```

제안 후보는 서로 겹칠 수 있으며, 후속 조정 단계에서 가장 강력한 비중복 파싱 결과를 선택할 수 있도록 신뢰도가 높은 순으로 정렬됩니다.

## 제안되는 구 유형

| 유형                  | 구조적 트리거                                                  |
| --------------------- | -------------------------------------------------------------- |
| `STREET_PHRASE`       | 숫자와 첫 글자가 대문자인 단어들 또는 하이픈으로 연결된 도로명 |
| `LOCALITY_PHRASE`     | 구분자 뒤 또는 행정구역/우편번호 옆의 대문자 시작 단어 시퀀스  |
| `VENUE_PHRASE`        | 도로 구 앞에 위치한 대문자 시작 구                             |
| `POSTCODE`            | `QueryShape`에서 인식된 우편번호 구간                          |
| `REGION_ABBREVIATION` | 끝부분에 위치한 주 또는 도 약어                                |
| `NUMERIC`             | 단독 숫자 토큰(건물 번호 후보)                                 |
| `HYPHENATED_COMPOUND` | `Winston-Salem`과 같은 하이픈 복합 명칭                        |

## API

- `groupPhrasesSync(input, shape, locale?, opts?)` — `PhraseProposal[]`을 반환하는 동기식 순수 경계 제안 함수.
- `groupPhrases(input, shape, locale?, opts?)` — `@mailwoman/core`의 `RuntimePipelineStages` 인터페이스와 일치하는 비동기 래퍼.
- 개별 규칙(`scoreStreetPhrase`, `scoreLocalityPhrase`, `scoreVenuePhrase`, `scorePostcodePhrase`, `scoreRegionAbbreviation`, `scoreNumeric`, `scoreHyphenatedCompound`, `tokenizeSegment`)은 직접 사용할 수 있도록 내보내집니다.

## 관련 패키지

- [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core) — 구 그룹화 및 그룹화 감사를 실행하는 런타임 파이프라인 코디네이터
- [`@mailwoman/kind-classifier`](https://www.npmjs.com/package/@mailwoman/kind-classifier) — 전체 쿼리 유형을 분류
- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — `computeQueryShape` 제공
- [Mailwoman 문서](https://mailwoman.post)

## 라이선스

`AGPL-3.0-only OR LicenseRef-Commercial` 이중 라이선스가 적용됩니다. 상용 라이선스를 통해 AGPL 소스 코드 공개 의무를 면제받을 수 있습니다 — [mailwoman.post/license](https://mailwoman.post/license)를 참조하세요.
