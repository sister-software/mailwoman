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

# @mailwoman/coastal

선택한 관리 시나리오, 시간 범위 및 기후 변화 여유치에 따라 잉글랜드 Environment Agency의 National Coastal Erosion Risk Mapping (NCERM)을 임의의 좌표에서 조회합니다. 이 패키지는 빠른 H3 인덱싱 SQLite 리더와 `coastal-england.db` 빌드 파이프라인을 제공합니다.

## 설치

```sh
npm install @mailwoman/coastal
```

Node.js `^24.22.3 || >=26.13.1`이 필요합니다.

## 빠른 시작

```ts
import { CoastalErosionLookup, DEFAULT_NCERM_SCENARIO } from "@mailwoman/coastal"

using lookup = new CoastalErosionLookup({
	databasePath: "/path/to/coastal-england.db",
})

const reading = lookup.lookup(50.7433, 0.2003, DEFAULT_NCERM_SCENARIO)

if (reading.kind === "designated") {
	for (const zone of reading.designations) {
		console.log(zone.distanceM, zone.defenceType, zone.policy)
	}
}

const instability = lookup.groundInstabilityAt(50.7433, 0.2003)
```

## 판독값 및 시나리오

모든 조회에는 시나리오 키가 필요하며 `designated` 또는 `unknown` 중 하나를 반환합니다. 인식되지 않는 시나리오 키는 오류를 발생시키므로 오타가 빈 결과로 오인되지 않습니다.

| 유형         | 의미                                                                                      |
| ------------ | ----------------------------------------------------------------------------------------- |
| `designated` | 요청된 시나리오의 공식 침식 폴리곤 중 하나 이상이 해당 좌표를 포함합니다.                 |
| `unknown`    | 해당 시나리오의 어떤 침식 폴리곤도 그 지점을 포함하지 않습니다. 안전을 단정하지 않습니다. |

NCERM은 지도화 범위 경계(mapped-extent footprint)를 공개하지 않으므로 이 레이어에는 `designated_absence` 판독값이 없습니다. 폴리곤 바깥의 좌표는 내륙이거나 지도화되지 않은 해안 구간에 있을 수 있습니다.

12개의 시나리오는 세 축으로 구성되며 `NCERM_` 접두사 없이 키가 지정됩니다(예: `NFI_2055_0CC` 또는 `SMP_2105_95CC`, `DEFAULT_NCERM_SCENARIO`는 `NFI_2055_0CC`로 설정됨).

| 축               | 값                                                                        |
| ---------------- | ------------------------------------------------------------------------- |
| 관리 시나리오    | `NFI` (향후 개입 없음) 또는 `SMP` (Shoreline Management Plans 이행 시)    |
| 시간 범위        | `2055` (중기) 또는 `2105` (장기)                                          |
| 기후 변화 여유치 | `0CC` (현재 기준), `70CC` (UKCP18 RCP8.5 70백분위수), `95CC` (95백분위수) |

지반 불안정성 폴리곤은 별도의 위험 요소를 나타내며 자체 테이블에 저장되고 `groundInstabilityAt(latitude, longitude)`를 통해서만 조회할 수 있습니다.

## 데이터베이스 빌드

OSGB36에서 WGS84로의 재투영이 미터 단위 정밀도를 유지하도록 영국 OSTN15 데이텀 그리드를 한 번 설치한 뒤, [`mailwoman`](https://www.npmjs.com/package/mailwoman) CLI로 Environment Agency의 OGC API Features 서비스에 대해 빌드하고 검증하세요.

```sh
projsync --area-of-use "United Kingdom"
mailwoman gazetteer build coastal --verify
```

## 데이터 출처 표기

잉글랜드용 NCERM 데이터는 Open Government Licence v3.0에 따라 공개됩니다. `coastal-england.db`의 결과를 재배포하거나 공개 표시할 때는 반드시 다음 출처를 포함해야 합니다.

> © Environment Agency copyright and/or database right 2025. All rights reserved.

Environment Agency는 NCERM 데이터가 개별 부동산에 대한 세부 정보를 제공할 수 없으며 홍수에 대한 어떠한 진술도 하지 않음을 명시하고 있습니다. 모든 판독값에는 관계 기관의 제품 한계가 `reading.limits`에 포함됩니다.

## 라이선스

`AGPL-3.0-only OR LicenseRef-Commercial` 이중 라이선스가 적용됩니다. 상업용 라이선스는 AGPL 소스 공유 의무를 면제합니다 — [mailwoman.post/license](https://mailwoman.post/license)를 참고하세요.
