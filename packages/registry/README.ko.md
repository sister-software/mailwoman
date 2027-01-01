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

# @mailwoman/registry

네트워크 호출 없이 브랜드(branded) TypeScript 타입으로 표준화된 지리 및 언어 식별자를 검증, 파싱, 상호 참조합니다. ISO 3166-1 국가, IATA 공항, BCP 47 언어 태그, ISO 639 언어, ISO 15924 문자 체계, 날짜 기준 국가 그룹, 그리고 SIMD 가속 WebAssembly 일괄 분류기를 지원합니다.

## 설치

```sh
npm install @mailwoman/registry
```

## 빠른 시작

```ts
import {
	alpha2ForAlpha3,
	groupingMembers,
	interpretCountryOrAirportCode,
	isCountryCodeAlpha2,
	parseLanguageTag,
	unicodeScriptsOf,
} from "@mailwoman/registry"

isCountryCodeAlpha2("GB") // true (narrows to ISO.CountryCode_3166_1_Alpha2)
alpha2ForAlpha3("AUS") // "AU"
interpretCountryOrAirportCode("AUS") // both Australia (ISO 3166-1) and Austin-Bergstrom Airport (IATA)
parseLanguageTag("JA-JPAN-JP") // canonical RFC 5646 tag: "ja-Jpan-JP"
unicodeScriptsOf("Jpan") // ["Hani", "Hira", "Kana"]
groupingMembers("eu", { at: "2026-12-10" }) // active EU member states on that date
```

## 하위 경로와 번들 크기

번들러가 실제로 사용하는 조회 아티팩트만 유지하도록 세분화된 하위 경로에서 가져오세요:

| 하위 경로                                     | 제공 기능                                                                               |
| --------------------------------------------- | --------------------------------------------------------------------------------------- |
| `@mailwoman/registry/iso3166/alpha2`          | `isCountryCodeAlpha2`, `parseCountryCodeAlpha2` (85바이트 비트셋)                       |
| `@mailwoman/registry/iso3166/alpha3`          | `isCountryCodeAlpha3`, `parseCountryCodeAlpha3`                                         |
| `@mailwoman/registry/iso3166/records`         | `getCountryByAlpha2`, `getCountryByAlpha3`, `getCountryByNumeric` (과거 사용 코드 포함) |
| `@mailwoman/registry/iso3166/relations`       | `alpha2ForAlpha3`, `alpha3ForAlpha2`, `alpha2ForNumeric`                                |
| `@mailwoman/registry/iata/airports/validate`  | `isAirportCode`, `parseAirportCode`                                                     |
| `@mailwoman/registry/iata/airports/records`   | `getAirportByIATA`, `airportsInCountry`                                                 |
| `@mailwoman/registry/overlap/country-airport` | `isCountryAirportCollision`, `interpretCountryOrAirportCode`                            |
| `@mailwoman/registry/bcp47/tag`               | `parseLanguageTag`, `isLanguageTag`, `impliedScript`                                    |
| `@mailwoman/registry/iso639/languages`        | `parseLanguageSubtag`, `getLanguage` (생략 문자 체계, 대언어, 범위)                     |
| `@mailwoman/registry/iso15924/codes`          | `parseScriptCode`, `getScript`, `unicodeScriptsOf`, `isWrittenInScript`                 |
| `@mailwoman/registry/groupings`               | `getGrouping`, `groupingMembers`, `groupingsOf`, `isGroupingID` (정치적 및 대륙별 그룹) |
| `@mailwoman/registry/normalize`               | `canonicalSpelling` (감사 플래그를 포함한 명시적 공백 제거 및 대문자 변환)              |

모든 조건자 함수는 컴파일된 스냅샷을 기준으로 정규 대소문자와 길이를 검사하여 `string`을 해당 브랜드 타입으로 좁힙니다. 모든 아티팩트의 프로필과 커버리지 메타데이터는 `inspectArtifact()`로 읽을 수 있습니다.

## WebAssembly 일괄 분류

번들된 스칼라 또는 SIMD WebAssembly 모듈을 사용해 단 한 번의 경계 호출로 패킹된 3글자 코드 대량 배치를 분류합니다:

```ts
import { readFile } from "node:fs/promises"

import { ClassifyMask, createRegistry, preferredWasmVariant, registryWasmURL } from "@mailwoman/registry/wasm"

const wasm = await readFile(registryWasmURL(preferredWasmVariant()))
const registry = await createRegistry({ wasm })

const packed = new TextEncoder().encode("AUSSFOGBR")
const masks = new Uint8Array(3)
registry.countryAirport.classifyManyInto(packed, masks)
// masks[0] === ClassifyMask.Country | ClassifyMask.Airport | ClassifyMask.Collision
```

## 데이터 출처

고정된 오픈 스냅샷에서 컴파일되었습니다: [Wikidata](https://www.wikidata.org/) ISO 3166-1 및 대륙 소속 정보(CC0), [OurAirports](https://ourairports.com/) `airports.csv`(퍼블릭 도메인), [IANA Language Subtag Registry](https://www.iana.org/assignments/language-subtag-registry/language-subtag-registry)(CC0 1.0), [세계은행](https://www.worldbank.org/ext/en/legal/terms-conditions/datasets) 국가 소득 그룹 분류(CC BY 4.0).

## 라이선스

`Apache-2.0` 라이선스 하에 배포됩니다 — [`LICENSE`](./LICENSE) 및 [`NOTICE`](./NOTICE)를 참고하세요.
