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

# @mailwoman/geographic-model

검증 가능한 출처(provenance)를 갖춘 안정적인 지리 개념, 활동 어포던스 및 외부 어휘 매핑을 모델링합니다. 결정론적 O(1) 조회 아티팩트로 컴파일되어 랭킹 가중치가 시맨틱 계층에 섞이지 않습니다.

## 설치

```sh
npm install @mailwoman/geographic-model
```

## 빠른 시작

패키지에 포함된 컴파일된 모델을 불러와 개념, 상위 개념, 외부 매핑을 직접 조회합니다.

```ts
import { createGeographicModelIndex, toConceptID } from "@mailwoman/geographic-model"
import { readCompiledGeographicModel } from "@mailwoman/geographic-model/packaged"

const model = await readCompiledGeographicModel()
const index = createGeographicModelIndex(model)

const pharmacy = toConceptID("pharmacy")
index.concept(pharmacy) // ConceptRecord
index.ancestorsOf(pharmacy) // ["establishment", "healthcare_facility", "place"]
index.derivedFactsAbout(pharmacy) // inherited and derived facts with full input provenance
```

## 스키마 및 컴파일러

조회 시점의 그래프 순회 없이 직접 작성한 지리 모델 문서를 검증하고 컴파일합니다.

- `validateGeographicModelDocument(input)` 및 `parseGeographicModelDocument(input)`은 구조, 테이블 간 참조, `isA` 순환 및 역관계 상호성을 검사하고 모든 문제를 JSONPath 위치와 함께 보고합니다.
- `compileGeographicModel(input)`은 추이적 `isA` 상속 폐포를 구체화하고 각 파생 사실을 생성한 모든 입력을 기록합니다.
- `serializeCompiledModel(model)`은 코드 포인트 순서로 키가 정렬된 정규적이고 바이트 단위로 동일한 JSON을 출력합니다.
- `@mailwoman/geographic-model/load`의 `loadGeographicModelDirectory(root)`는 JSON 소스 파일 디렉터리를 하나의 검증된 문서로 병합합니다.

작성된 개념, 소스 관측 및 파생 사실은 서로 분리된 브랜드 식별자 타입을 사용하며 수치 점수 필드를 제외하여, 세계 지식을 학습된 랭킹 모델과 분리된 상태로 유지합니다.

## 라이선스

`AGPL-3.0-only OR LicenseRef-Commercial` 이중 라이선스로 제공됩니다. 상용 라이선스는 AGPL 소스 코드 공개 의무를 면제합니다 — 자세한 내용은 [mailwoman.post/license](https://mailwoman.post/license)를 참조하세요.
