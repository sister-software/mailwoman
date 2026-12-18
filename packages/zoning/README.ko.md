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

# @mailwoman/zoning

아일랜드 지방자치단체가 채택한 용도지역(조닝) 계획을 임의의 좌표에서 조회합니다. 이 패키지는 H3 인덱스 기반 SQLite 리더와 `zoning-ireland.db`용 로컬 빌드 파이프라인을 제공하며, 각 지자체의 법정 용도지역 코드 원문, 전국 Generalised Zoning Type 대응 코드, 계획 메타데이터 및 유효 기간을 반환합니다.

## 설치

```sh
npm install @mailwoman/zoning
```

Node.js `^24.22.3 || >=26.13.1`이 필요합니다.

## 빠른 시작

```ts
import { ZoningLookup } from "@mailwoman/zoning"

using lookup = new ZoningLookup({
	databasePath: "/path/to/zoning-ireland.db",
})

const reading = lookup.lookup(53.3498, -6.2603)

if (reading.kind === "designated") {
	for (const zone of reading.designations) {
		console.log(zone.jurisdiction.name, zone.localCode, zone.crosswalk?.code, zone.plan.validTo)
	}
}
```

## 주요 기능

- **존재 여부 기반 조회(`designated` 대 `unknown`):** 채택된 계획 폴리곤이 하나 이상 해당 지점을 포함하면 `designated`를, 그렇지 않으면 `unknown`을 반환합니다. 폴리곤이 없다고 해서 해당 토지가 비지정 지역이라고 단정하지 않습니다. 명시적으로 비지정으로 표시된 폴리곤만 `unzoned: true`를 설정합니다.
- **지방 코드 원문 및 폴리곤별 대응 코드:** 하나의 지방 코드가 폴리곤마다 여러 일반 유형에 대응할 수 있으므로 각 지방자치단체의 법정 `localCode`를 전국 공통 `IE-GZT` 일반 코드(`crosswalk`)와 함께 보존합니다.
- **전체 계획 메타데이터 및 중첩:** Local Area Plan이 Development Plan과 겹치는 경우 중첩되는 모든 폴리곤을 `plan.level`(`DP`, `LAP`, `SDZ`), `validFrom`, `validTo`, `currentPlan`과 함께 반환합니다.
- **아일랜드 전역 범위:** 전국 MyPlan.ie 내보내기 데이터를 기반으로 아일랜드 공화국 31개 지방자치단체 중 30개 지자체를 포함합니다(공개된 내보내기 데이터에는 Donegal County Council이 포함되어 있지 않습니다).

## 데이터베이스 빌드

[`mailwoman`](https://www.npmjs.com/package/mailwoman) CLI를 사용하여 로컬에서 `zoning-ireland.db`를 빌드하고 검증합니다.

```sh
# Build the national layer from the published MyPlan.ie export
mailwoman gazetteer build zoning

# Verify against the Department's live feature service
mailwoman gazetteer build zoning --verify
```

## 데이터 라이선스 및 출처

이 npm 패키지는 코드만 배포합니다. 빌드된 `zoning-ireland.db` 데이터베이스는 **로컬 빌드 전용**(`tier: build-local`, `license: NOASSERTION`)이며, MyPlan.ie 및 `data.gov.ie`의 공개 고지에 제3자 저작권(`© Tailte Éireann. All rights reserved. License No. 2023/OSi_NMA_073`)이 명시되어 있어 재배포되지 않습니다.

Department of Housing, Local Government and Heritage는 Generalised Zoning Types 데이터가 지방자치단체의 법정 용도지역에 대한 법적 정의가 아님을 명시하고 있습니다. 구속력이 있는 용도지역 범위는 항상 해당 지방자치단체에 직접 확인하세요.

## 라이선스

`AGPL-3.0-only OR LicenseRef-Commercial` 이중 라이선스가 적용됩니다. 상업용 라이선스는 AGPL 소스 코드 공개 의무를 면제합니다 — [mailwoman.post/license](https://mailwoman.post/license)를 참조하세요.
