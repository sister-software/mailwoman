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

# @mailwoman/flood

잉글랜드에 대한 영국 환경청(Environment Agency)의 Flood Map for Planning 지정 구역을 건물 지붕 수준의 정밀도로 조회합니다. 이 패키지는 단순화되지 않은 공식 폴리곤 위의 빠른 H3 인덱스 기반 SQLite 리더와 `flood.db` 빌드 파이프라인을 제공합니다.

## 설치

```sh
npm install @mailwoman/flood
```

Node.js `^24.22.3 || >=26.13.1`이 필요합니다.

## 빠른 시작

```ts
import { FloodZoneLookup } from "@mailwoman/flood"

using lookup = new FloodZoneLookup({
	databasePath: "/path/to/flood.db",
})

const reading = lookup.lookup(51.5007, -0.1246)
console.log(reading.kind, reading.zoneCode, reading.definition?.label)
```

## 조회 결과

리더는 지정 구역, 비지정 확인 구역 및 미매핑 지역을 엄격히 구분합니다.

| 유형                 | 의미                                                                                       |
| -------------------- | ------------------------------------------------------------------------------------------ |
| `designated`         | 환경청이 이 좌표에 `FZ2` 또는 `FZ3`를 지정했으며 단순화되지 않은 링으로 검증되었습니다.    |
| `designated_absence` | 이 지점은 잉글랜드의 매핑 범위 내에 있으며 `FZ2` 및 `FZ3` 외부(Flood Zone 1)에 위치합니다. |
| `unknown`            | 이 지점은 잉글랜드의 적용 범위 외부(예: 웨일스, 스코틀랜드 또는 북아일랜드)에 위치합니다.  |

모든 조회 결과는 개별 부동산에 대한 위험 평가가 아니라 관할 기관 지도에 관한 진술입니다. Flood Zone 1은 지표수, 지하수, 하수도 고장 또는 홍수 방어 시설 뒤편의 잔여 위험에 대해 아무런 보증을 하지 않습니다. 모든 결과에는 기관이 명시한 제한 사항이 `reading.limits`에 포함됩니다.

## 데이터베이스 빌드

OSGB36에서 WGS84로의 재투영이 미터 단위 정밀도를 유지하도록 영국 OSTN15 데이텀 그리드를 한 번 설치한 뒤, [`mailwoman`](https://www.npmjs.com/package/mailwoman) CLI를 사용하여 환경청의 OGC API Features 서비스에 대해 빌드 및 검증을 수행합니다.

```sh
projsync --area-of-use "United Kingdom"
mailwoman gazetteer build flood --verify
```

## 데이터 출처 표기

Flood Map for Planning 데이터와 영국 통계청(Office for National Statistics)의 잉글랜드 경계는 Open Government Licence v3.0 하에 공개됩니다. `flood.db` 결과를 재배포하거나 공개 표시할 때는 반드시 두 출처 표기를 모두 포함해야 합니다.

> © Environment Agency copyright and/or database right 2025. All rights reserved.

> Contains National Statistics data © Crown copyright and database right 2025. Contains OS data © Crown copyright and database right 2025.

## 라이선스

`AGPL-3.0-only OR LicenseRef-Commercial` 이중 라이선스가 적용됩니다. 상용 라이선스를 통해 AGPL 소스 코드 공개 의무가 면제됩니다 — 자세한 내용은 [mailwoman.post/license](https://mailwoman.post/license)를 참고하세요.
