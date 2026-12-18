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

# @mailwoman/soil

미국의 모든 좌표에서 USDA NRCS SSURGO 토양 토지이용능력 분포를 조회합니다. 이 패키지는 다성분 토양 혼합 비율, 조사 날짜 및 명시적 결측 상태를 보존하는 H3 인덱스 기반 SQLite 리더와 `soil.db` 빌드 파이프라인을 제공합니다.

## 설치

```sh
npm install @mailwoman/soil
```

Node.js `^24.22.3 || >=26.13.1`이 필요합니다.

## 빠른 시작

```ts
import { SoilCapabilityLookup } from "@mailwoman/soil"

using lookup = new SoilCapabilityLookup({
	databasePath: "/path/to/soil.db",
})

const reading = lookup.lookup(41.5868, -93.625)

if (reading.kind === "designated" && reading.distribution) {
	console.log(reading.distribution.topClass, reading.distribution.topClassShare, reading.distribution.classShares)
	console.log(reading.surveyArea?.areaSymbol, reading.surveyArea?.saverest, reading.surveyArea?.surveySourceDate)
}
```

## 주요 기능

- **면적 가중 능력 분포:** 대부분의 SSURGO 지도 단위에는 여러 토양 성분이 포함됩니다. 해상도 9의 각 H3 셀은 `classShares`, `topClass`, `topClassShare`, `otherShare`, `mappedShare`를 저장하므로 호출자는 셀에서 최상위 등급이 차지하는 비중을 항상 확인할 수 있습니다.
- **다섯 가지 명확한 조회 상태:** 경작 불가로 평가된 토지(`classShares`의 `"8"` 등급)를 `unratedShare`, `notRateableShare`(수역 및 암반), `noDataShare`(`NOTCOM`/`NOTPUB`), 그리고 조사 범위 밖의 `unknown`과 구분합니다.
- **이중 날짜 조사 출처:** 조사 구역별로 NRCS의 연간 테이블 갱신 날짜(`saverest`)와 기반 현장 조사 날짜(`surveySourceDate`), 제목, 지도 축척을 모두 기록합니다.
- **조건부 농지 어휘 원문 보존:** NRCS 농지 분류 문자열을 원문 그대로 보존하고 `FarmlandScope`(`farmlandScope`)를 함께 제공하여 국가 기준 우량 농지와 주 및 지역 지정을 구분합니다.
- **명시적 제품 한계:** SSURGO 데이터는 현장 토양 검사를 대체하지 않으므로 모든 조회 결과의 `reading.limits`에 NRCS의 계획 용도 한정 주의 사항이 포함됩니다.

## 데이터베이스 빌드

[`mailwoman`](https://www.npmjs.com/package/mailwoman) CLI를 사용하여 USDA Soil Data Access 기준으로 단일 조사 구역 또는 주 전체를 빌드하고 검증합니다.

```sh
# Build and verify one county survey area
mailwoman gazetteer build soil --area IA153 --verify

# Build and verify an entire state
mailwoman gazetteer build soil --region IA --verify
```

## 데이터 출처

토양 조사 데이터는 미국 농무부 자연자원보전국(U.S. Department of Agriculture, Natural Resources Conservation Service, USDA NRCS SSURGO)이 공개하는 공공 정보입니다. 빌드된 모든 데이터베이스는 기관이 요청한 출처 표기를 `layer_manifest.attribution`에 저장합니다.

> U.S. Department of Agriculture, Natural Resources Conservation Service.

## 라이선스

`AGPL-3.0-only OR LicenseRef-Commercial` 이중 라이선스가 적용됩니다. 상업용 라이선스는 AGPL 소스 코드 공개 의무를 면제합니다 — [mailwoman.post/license](https://mailwoman.post/license)를 참조하세요.
