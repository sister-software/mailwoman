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
