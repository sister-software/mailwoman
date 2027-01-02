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

# @mailwoman/record

지오코드 우선 매칭 및 중복 제거를 위해 깔끔한 순수 TypeScript 레코드를 생성합니다. 우편 주소를 정규화하고, 칭호·접미사·성씨 전치사가 포함된 인명을 파싱하며, 관할권과 도메인을 고려하여 조직 이름에서 법인격 표기를 제거합니다.

## 설치

```sh
npm install @mailwoman/record
```

## 빠른 시작

```ts
import { canonicalizeOrganizationName, parsePersonName, toPostalAddress } from "@mailwoman/record"

const address = toPostalAddress(
	{ house_number: "1600", road: "Amphitheatre Parkway", city: "Mountain View", state: "CA", postcode: "94043" },
	{ country: "US" }
)
// { blockingKey: "hn=1600|st=amphitheatre parkway|loc=mountain view|reg=ca|pc=94043", formatted: "…", geocode: null, … }

parsePersonName("Dr. Elena de la Vega, MD")
// { prefix: "Dr.", given: "Elena", middle: null, family: "Vega", familyParticle: "de la", suffix: "MD", nickname: null }

canonicalizeOrganizationName("Acme Health LLC dba Acme Clinic")
// { raw: "…", canonical: "acme health", designations: ["llc"], dba: "acme clinic" }
```

## 정규화기

- **주소 레코드** (`@mailwoman/record/address`) — `toPostalAddress()`는 파싱된 구성 요소에 결정론적 매칭 키와 [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex)의 포맷된 문자열을 결합하며, `withGeocode()`는 해석된 좌표와 계층 메타데이터를 연결합니다.
- **인명** (`@mailwoman/record/name`) — `parsePersonName()`은 접두사, 이름과 중간 이름, 성씨 전치사(`van`, `de la`, `von`), 성씨, 세대 및 전문 접미사, 별명을 분리하며 `Last, First` 역순 표기도 지원합니다.
- **조직 이름** (`@mailwoman/record/organization`) — `canonicalizeOrganizationName()`은 DBA 구문을 추출하고 법인 형태(`LLC`, `GmbH`, `SAS`)를 제거하며, 선택적 `{ jurisdiction, domain }` 팩(예: 의료 약어를 유지하는 `{ domain: "healthcare" }`)을 지원합니다.

엔드투엔드 레코드 연결을 위해 이 정규화기들을 [`@mailwoman/match`](https://www.npmjs.com/package/@mailwoman/match) 또는 [`@mailwoman/entity-resolution`](https://www.npmjs.com/package/@mailwoman/entity-resolution)과 함께 사용하세요.

## 라이선스

`AGPL-3.0-only OR LicenseRef-Commercial` 이중 라이선스가 적용됩니다. 상용 라이선스는 AGPL 소스 코드 공개 의무를 면제합니다 — 자세한 내용은 [mailwoman.post/license](https://mailwoman.post/license)를 참조하세요.
