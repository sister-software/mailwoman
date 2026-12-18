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
