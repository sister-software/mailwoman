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

# @mailwoman/codex

국가별 우편 주소 포매터, 레이아웃 검증기, 정규 키 생성기, 그리고 우편 참조 라이브러리입니다. 네트워크 호출이나 데이터베이스 없이 197개 국가를 지원하며 Node, 브라우저, 에지 워커에서 동작합니다.

## 설치

```sh
npm install @mailwoman/codex
```

## 빠른 시작

```ts
import { formatAddress, formatAddressRow } from "@mailwoman/codex/address/format"

formatAddress(
	{ house_number: "1600", street: "Pennsylvania Ave NW", locality: "Washington", region: "DC", postcode: "20500" },
	"US"
)
// "1600 Pennsylvania Ave NW\nWashington, DC 20500"

formatAddress({ street: "Willy-Brandt-Straße", house_number: "1", locality: "Berlin", postcode: "10557" }, "DE", {
	singleLine: true,
})
// "Willy-Brandt-Straße 1, 10557 Berlin"

formatAddressRow({ locality: "Paris", region: "Île-de-France", postcode: "75008" }, "FR", { singleLine: true })
// { raw: "75008 Paris", components: { postcode: "75008", locality: "Paris" }, unplaced: ["region"], script: "latin" }
```

## 포맷, 검증 및 매칭

- **`formatAddress(components, country, options?)`** (`@mailwoman/codex/address/format`)는 기본적으로 우편봉투 형식의 여러 줄로 렌더링하며, `singleLine: true`를 설정하면 각 국가의 한 줄 표기 관례에 따라 줄을 합칩니다. 누락된 구성 요소가 있어도 불필요한 구분 기호가 남지 않으며, 알 수 없는 국가는 `""`을 반환합니다.
- **`formatAddressRow(components, country, options?)`** (`@mailwoman/codex/address/format`)는 포맷된 문자열과 함께 배치된 구성 요소, 해당 국가 레이아웃에서 생략된 `unplaced` 태그, 선택된 문자 체계를 반환합니다.
- **`validateRequiredComponents(components, country, options?)`** (`@mailwoman/codex/address/validate`)는 구성 요소 맵이 등록된 국가 우편 레이아웃의 모든 필수 슬롯을 충족하는지 확인합니다.
- **`canonicalKey(components, options?)`** (`@mailwoman/codex/address/key`)는 레코드 연결을 위해 결정적이고 소문자로 변환되며 발음 구별 기호가 제거된 매칭 키를 생성합니다.
- **`renderAddress(layout, components)`** (`@mailwoman/codex/address/render`)는 하이라이터나 사용자 정의 UI 렌더러를 위한 태그 지정 `AddressPiece[]` 스팬을 반환합니다.

```ts
import { canonicalKey } from "@mailwoman/codex/address/key"
import { validateRequiredComponents } from "@mailwoman/codex/address/validate"

validateRequiredComponents(
	{ house_number: "1600", street: "Pennsylvania Ave NW", locality: "Washington", region: "DC", postcode: "20500" },
	"US"
)
// { status: "valid", country: "US", missing: [], ... }

canonicalKey({
	house_number: "123",
	street: "Main",
	street_suffix: "St",
	locality: "Portland",
	region: "OR",
	postcode: "97201",
})
// "123|main|st|portland|or|97201"
```

## 국가별 참조 테이블

루트 내보내기는 주요 주소 체계(`us`, `fr`, `gb`, `de`, `ca`, `au`, `jp`, `nz`)에 대한 표준 우편 테이블과 브랜드 타입을 제공합니다.

```ts
import { fr, us } from "@mailwoman/codex"

us.matchTrailingSuffix("Amphitheatre Pkwy")
// { canonical: "PARKWAY", matched: "Pkwy" }

fr.departementOfCodePostal("75008")
// "75"
```

| 네임스페이스 | 내용                                                                                                         |
| ------------ | ------------------------------------------------------------------------------------------------------------ |
| `us`         | USPS Pub 28 도로 접미사, 방향 표기, 호실 지정자, 군사 우편 주소, ZIP 유형, 주 코드                           |
| `fr`         | La Poste 우편번호(code postal) 헬퍼, CEDEX 규칙, 데파르트망(département) 및 레지옹(région) 테이블, 도로 유형 |
| `gb`         | Royal Mail 우편번호 헬퍼, 구성국, 우편 도시(post town) 관례                                                  |
| `de`         | Deutsche Post 우편번호(Postleitzahl) 헬퍼, 연방주(Bundesland) 코드, 도로 접미사                              |
| `ca`         | Canada Post 우편번호 헬퍼, 주 코드, 도시 및 농촌 FSA 검사                                                    |
| `au`         | Australia Post 우편번호 헬퍼 및 주 약어                                                                      |
| `jp`         | 일본 도도부현 테이블 및 주소 헬퍼                                                                            |
| `nz`         | 뉴질랜드 우편번호 및 지역 헬퍼                                                                               |

주소 줄 골격은 Google의 [libaddressinput](https://github.com/google/libaddressinput)(Apache-2.0)과 UPU S42 템플릿에서 파생되었습니다.

## 관련 패키지

- [`mailwoman`](https://www.npmjs.com/package/mailwoman) — 자유 형식 주소를 구조화된 구성 요소로 파싱
- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — 우편번호 구문 검증, 스팬 탐지 및 세분화 등급
- [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver) — 파싱된 트리를 지명 사전과 대조해 해석
- [Mailwoman 문서](https://mailwoman.post)

## 라이선스

`AGPL-3.0-only OR LicenseRef-Commercial` 이중 라이선스로 제공됩니다. 상용 라이선스는 AGPL 소스 공개 의무를 면제합니다 — 자세한 내용은 [mailwoman.post/license](https://mailwoman.post/license)를 참고하세요.
