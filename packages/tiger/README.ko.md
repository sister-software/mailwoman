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

# @mailwoman/tiger

미국 인구조사국(US Census) GEOID를 파싱 및 포맷하고, 주 및 준주 FIPS 코드를 검증하며, TIGER/Line 셰이프파일 경로를 생성하고, 전국 인구조사 지명 사전 파일을 완전한 TypeScript 타입과 함께 가져옵니다.

## 설치

```sh
npm install @mailwoman/tiger
```

Node.js `^24.22.3 || >=26.13.1`이 필요합니다.

## 빠른 시작

```ts
import { FIPSStateCode, formatGeoID, parseGeoID, StateName, TIGERLevel, TIGERStateLevelZIPPath } from "@mailwoman/tiger"

const parsed = parseGeoID("482012231001050")
console.log(parsed?.state_code, parsed?.county_code, parsed?.tract_code, parsed?.block_code)
// "48" "201" "223100" "1050"

console.log(formatGeoID(parsed!)) // "482012231001050"
console.log(StateName.TX, FIPSStateCode.TX) // "Texas" "48"

const zipPath = TIGERStateLevelZIPPath(FIPSStateCode.TX, TIGERLevel.Tract, 2023)
// "/geo/tiger/TIGER2023/TRACT/tl_2023_48_tract.zip"
```

## 주요 기능

- **GEOID 파싱 및 포맷:** `parseGeoID`, `parseFIPSBlockGeoID`, `parseFIPSTractGeoID`, `formatGeoID`, `isGeoIDComponent`가 브랜디드 TypeScript 타입으로 주, 카운티, 카운티 하위 구역, 인구조사구(tract), 블록 그룹 및 15자리 집계 블록 식별자를 처리합니다.
- **미국 주 및 준주 레지스트리:** `FIPSStateCode`, `FIPSTerritoryCode`, `AdminLevel1Code`, `StateAbbreviation`, `TerritoryAbbreviation`, `StateName`과 타입 서술자(`isStateFIPSCode`, `isStateAbbreviation`, `isStateLevelAbbreviation`)를 내보냅니다.
- **TIGER 메타데이터 테이블:** 타입이 지정된 MAF/TIGER Feature Class Codes(`class-code`), Legal/Statistical Area Descriptions(`legal-statistical-area`) 및 기능 상태 코드(`functional-status`)를 포함합니다.
- **TIGER/Line 파일 매니페스트:** `TIGERStateLevelFileName`, `TIGERStateLevelZIPPath`, `TIGERNationZIPPath`, `TIGERStateManifest`, `parseTIGERRelease`를 통해 인구조사국 표준 아카이브 경로와 주별 셰이프파일 매니페스트를 생성합니다.
- **다운로드 및 지명 사전 SDK(`@mailwoman/tiger/sdk/*`):** TIGER/Line 셰이프파일을 가져오고 GNIS 및 GEOID 연계 정보가 포함된 미국 인구조사국 전국 지명 사전 파일(`place`, `cousubs`, `cbsa`)을 파싱합니다.

## 데이터 출처

미국 인구조사국(US Census Bureau) TIGER/Line Shapefiles 및 Gazetteer Files는 미국 연방정부의 저작물이며 17 U.S.C. § 105에 따라 퍼블릭 도메인에 속합니다.

## 라이선스

`AGPL-3.0-only OR LicenseRef-Commercial` 이중 라이선스가 적용됩니다. 상업용 라이선스는 AGPL 소스 코드 공개 의무를 면제합니다 — [mailwoman.post/license](https://mailwoman.post/license)를 참조하세요.
