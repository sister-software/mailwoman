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
