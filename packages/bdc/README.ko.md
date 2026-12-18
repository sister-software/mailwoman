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

# @mailwoman/bdc

인구 조사 블록 또는 H3 셀 단위로 FCC Broadband Data Collection (BDC) 가용성 신고 내역을 조회하고, 사업자별 속도 구간을 확인하며, 신고 기록을 물리적 통신 인프라 근거와 결합합니다.

## 설치

```sh
npm install @mailwoman/bdc
```

Node.js `^24.22.3 || >=26.13.1`이 필요합니다.

## 빠른 시작

```ts
import { BroadbandTechnologyCode, filingLandscape, pluckBroadbandTechnologyCategoryFromCode } from "@mailwoman/bdc"
import { DatabaseClient } from "@mailwoman/sqlite/client"

using db = new DatabaseClient("/path/to/bdc.db", { readOnly: true })

const landscape = await filingLandscape(db, {
	geoids: ["360470504012000"],
})

console.log(landscape.vintage, landscape.surveyed_block_count, landscape.filings)
console.log(pluckBroadbandTechnologyCategoryFromCode(BroadbandTechnologyCode.OpticalCarrierFiber)) // "FIBER"
```

## 기능

- **블록 신고 요약 (`filingLandscape`, `geoidCellResolver`):** 기술 코드와 다운로드 속도 구간(`under-25`, `25-100`, `100-1000`, `gigabit`)별로 고유 사업자 블록 수를 요약하며 조사된 블록과 미조사 지역을 명확히 구분합니다.
- **광대역 신고 근거 검증 (`plausibilityCheck`, `nearestInfrastructure`):** BDC 신고 요약과 가장 가까운 k개의 통신 인프라 POI(`telecom_exchange`, `telecom_cabinet`, `data_center`, `tower_comms`)를 결합하고, 조사 데이터가 없을 때는 기권(abstention) 결과를 반환합니다.
- **Dossier 통합 (`bdcLayerReadings`, `bdcTechnologyLayer`):** 블록 단위의 케이블 및 광섬유 신고를 [`@mailwoman/dossier`](https://www.npmjs.com/package/@mailwoman/dossier)용 날짜별 레이어 판독값으로 변환합니다.
- **타입이 지정된 FCC 기술 정의:** DSL, 케이블, 광섬유, 고정 무선 및 위성 코드를 포괄하는 `BroadbandTechnologyCode`, `BroadbandTechnologyCategory`와 카테고리 조회 헬퍼를 내보냅니다.
- **데이터베이스 빌더 SDK (`@mailwoman/bdc/sdk/*`):** FCC 가용성 CSV를 가져와 파싱하고 수집하여 15자리 인구 조사 블록 GEOID와 H3 셀로 인덱싱된 봉인된 `bdc.db` SQLite 레이어를 구축합니다.

## CostQuest Fabric 경계

FCC BDC Fabric(Broadband Serviceable Location의 `location_id` 값을 건물 지점과 필지에 매핑함)은 CostQuest Associates가 라이선스를 보유합니다. 이 패키지는 Fabric의 데이터를 수집, 배포 또는 파생하지 않습니다. 저장된 모든 `location_id`는 Fabric 라이선스 보유 사용자가 자체 사본과 조인할 수 있는 불투명한 조인 키로만 유지되며, 모든 내장 공간 인덱싱은 인구 조사 블록과 H3 단위로 동작합니다.

## 데이터 출처 표기

공개 FCC Broadband Data Collection 가용성 신고 자료는 미국 정부(Federal Communications Commission)의 저작물입니다.

## 라이선스

`AGPL-3.0-only OR LicenseRef-Commercial` 이중 라이선스가 적용됩니다. 상업용 라이선스는 AGPL 소스 공유 의무를 면제합니다 — [mailwoman.post/license](https://mailwoman.post/license)를 참고하세요.
