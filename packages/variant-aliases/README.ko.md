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

# @mailwoman/variant-aliases

호출자의 로캘을 사용해 지역 속어와 현지 브랜드명을 정규 편의시설 카테고리 및 브랜드 표시 이름으로 매핑합니다. 조회 시 외부 의존성 없이 호주의 `servo`를 `fuel`로, 일본의 `マクド`를 `McDonald's`로, 퀘벡의 `PFK`를 `KFC`로 변환합니다.

## 설치

```sh
npm install @mailwoman/variant-aliases
```

## 빠른 시작

```ts
import { lookupVariantAliases } from "@mailwoman/variant-aliases"

const matches = lookupVariantAliases("servo", "en-AU")

for (const { alias, confidence } of matches) {
	const value = alias.kind === "amenity" ? alias.category : alias.brand
	console.log(value, confidence) // fuel 1
}
```

편의시설 별칭은 `fuel`과 같은 카테고리로 해석됩니다. 브랜드 별칭은 `McDonald's`와 같은 표시 이름으로 해석됩니다.

## 로캘 일치

`lookupVariantAliases`는 앞뒤 공백을 제거하고 입력을 소문자로 변환한 뒤 전체 문구를 번들된 별칭 테이블과 대조합니다. 더 긴 쿼리에서 부분 문자열을 추출하거나 퍼지 매칭을 적용하지 않습니다.

| 로캘 관계            | 신뢰도    |
| -------------------- | --------- |
| 정확한 로캘 태그     | `1`       |
| 동일한 언어 서브태그 | `0.5`     |
| 다른 언어            | 일치 없음 |

로캘 비교는 대소문자를 구분하므로 `en-AU` 또는 `fr-CA`처럼 일관된 대소문자의 BCP 47 태그를 전달하세요. 예를 들어 `en-US`로 `servo`를 조회해도 언어 폴백을 통해 신뢰도 `0.5`로 `en-AU` 항목과 일치합니다.

## API

- `lookupVariantAliases(text, locale)`은 일치하는 별칭을 신뢰도가 높은 순서대로 반환합니다.
- `resolveLocaleScope(locales, locale)`은 로캘 범위 일치를 직접 평가합니다. `null` 로캘 목록은 제한이 없으며, 범위가 지정된 항목에 감지된 로캘이 없으면 `null`을 반환합니다.
- `getAllAliases()`는 번들된 모든 읽기 전용 별칭 레코드를 반환합니다.
- `VARIANT_ALIAS_VERSION`은 번들된 테이블 버전을 식별합니다.

전체 카테고리 및 브랜드 분류 체계 조회는 [`@mailwoman/poi-taxonomy`](https://www.npmjs.com/package/@mailwoman/poi-taxonomy)를 참고하세요.

## 라이선스

`AGPL-3.0-only OR LicenseRef-Commercial`로 이중 라이선스가 적용됩니다. 상업용 라이선스는 AGPL 소스 공개 의무를 면제합니다 — 자세한 내용은 [mailwoman.post/license](https://mailwoman.post/license)를 참고하세요.
