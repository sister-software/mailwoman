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

# @mailwoman/evidence

데이터 소스가 관측한 사실과 모델이 추론한 결과를 명확히 구분합니다. 이 경량 패키지는 관측, 관계, 사전 확률(prior), 커버리지 검증 배제, 파생 투영을 위한 TypeScript 타입, Zod 스키마, 생성자를 제공합니다.

## 설치

```sh
npm install @mailwoman/evidence
```

## 빠른 시작

```ts
import { Assertion, EvidenceSchema, observation, prior, relation } from "@mailwoman/evidence"

const observed = observation("example-register", null, { locality: "Paris" })
const membership = relation({
	source: "example-register",
	vintage: "2026-01-01",
	relationship: "locality belongs to region",
	assertion: Assertion.Authoritative,
})
const preference = prior("example-model", "locality", 0.8)

EvidenceSchema.parse(observed)
console.log(membership.score) // null
console.log(preference.kind) // "prior"
```

## 증거 모델

| 종류          | 의미                                                                                  |
| ------------- | ------------------------------------------------------------------------------------- |
| `observation` | 식별된 출처에서 가져온 값으로, 기준 날짜가 있거나 날짜가 없을 때는 `null`을 가집니다. |
| `relation`    | 엔티티 간의 권위적 또는 추론된 연결입니다. 권위적 관계는 수치 점수를 거부합니다.      |
| `prior`       | 후보를 증명하거나 배제하지 않고 순위 결정만 안내하는 확률 가중치입니다.               |
| `exclusion`   | 커버리지가 거부를 허용할 때만 `requireExclusionBasis()`로 생성되는 부정 증거입니다.   |

루트 진입점은 `EpistemicStatus`, `Assertion`, `AssertedProposition`, `StatementKind`, `foldIdentity()`, `projectDerivation()`, `buildRegionClaim()`도 함께 내보냅니다.

## 라이선스

`AGPL-3.0-only OR LicenseRef-Commercial` 듀얼 라이선스입니다. 상용 라이선스를 사용하면 AGPL 소스 공개 의무가 면제됩니다. 자세한 내용은 [mailwoman.post/license](https://mailwoman.post/license)를 참고하세요.
