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

# @mailwoman/poi-taxonomy

Node 또는 브라우저에서 `"supermarket"`이나 `"coffee shop"` 같은 일상적인 장소 검색어를 표준 관심 지점(POI) 카테고리, Overture Maps 카테고리 ID, 상위 계층 구조, Wikidata 기반 브랜드 레코드로 변환합니다.

## 설치

```sh
npm install @mailwoman/poi-taxonomy
```

## 빠른 시작

```ts
import { lookupPOIBrand, lookupPOICategory, resolveOvertureCategories } from "@mailwoman/poi-taxonomy"

const matches = lookupPOICategory("supermarket", "en-GB")
const overtureIDs = resolveOvertureCategories("supermarket")
const brands = lookupPOIBrand("Starbucks")

console.log(matches[0]?.categoryID) // "supermarket"
console.log(overtureIDs.includes("grocery_store")) // true
console.log(brands[0]?.wikidata) // "Q37158"
```

## 주요 API

- **카테고리 조회** — `lookupPOICategory(text, locale?)`는 로캘을 고려한 신뢰도 점수로 정확한 구문을 매칭하며, `lookupPOICategoryLocaleNormalized()`, `lookupPOICategoryTypo()`, `lookupAmbiguousPOIPhrase()`를 함께 제공합니다.
- **계층 및 Overture 매핑** — `getPOICategory()`, `getAllCategories()`, `resolveOvertureCategories()`, `selectDomainParentCategory()`, `selectImmediateParentCategory()`, `resolveAggregationCategory()`.
- **브랜드 해석** — `lookupPOIBrand()`, `resolveBrandName()`, `getBrand(wikidata)`, `getAllBrands()`.

## 브라우저 사용법

Node 파일 시스템 API가 없는 브라우저나 엣지 번들에서는 `@mailwoman/poi-taxonomy/table`에서 순수 팩토리 함수를 가져오고 `@mailwoman/poi-taxonomy/data/*.json`에 포함된 JSON 테이블을 전달하세요:

```ts
import { createPOIBrandLookup, createPOITaxonomyLookup } from "@mailwoman/poi-taxonomy/table"
import type { POITaxonomyTable } from "@mailwoman/poi-taxonomy/types"

export function createCategorySearch(table: POITaxonomyTable) {
	return createPOITaxonomyLookup(table)
}
```

## 데이터 출처

카테고리 매핑은 [Overture Maps](https://overturemaps.org/) Places 카테고리 분류 스냅샷에 엄선된 동의어와 인프라 확장을 결합해 구성됩니다.

## 라이선스

`AGPL-3.0-only OR LicenseRef-Commercial` 이중 라이선스가 적용됩니다. 상업용 라이선스는 AGPL 소스 코드 공개 의무를 면제합니다 — [mailwoman.post/license](https://mailwoman.post/license)를 참고하세요.
