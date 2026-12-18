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

# @mailwoman/filer

임의의 기준일 시점으로 FCC Registration Numbers (FRNs), Form 499 신고자 ID, BDC 제공업체 ID 및 지주회사 계열 전반에 걸쳐 미국 광대역 및 통신 신고 사업자를 해석하고 상호 참조합니다.

## 설치

```sh
npm install @mailwoman/filer
```

Node.js `^24.22.3 || >=26.13.1`이 필요합니다.

## 빠른 시작

```ts
import { familyRollup, filerLookup, toFRN, type FilerDatabase } from "@mailwoman/filer"
import { DatabaseClient } from "@mailwoman/sqlite/client"

using db = new DatabaseClient<FilerDatabase>("/path/to/filer.db", { readOnly: true })

const frn = toFRN("0001753557")

if (frn) {
	const result = await filerLookup(db, { frn, asOf: "2026-01-01" })
	console.log(result.identifiers, result.cluster, result.families)

	const families = await familyRollup(db, { nodeID: result.node.node_id, asOf: "2026-01-01" })
	console.log(families)
}
```

## 주요 기능

- **식별자 간 조회 (`filerLookup`):** 정확한 `frn`, `form499ID` 또는 `bdcProviderID`로 조회하여 연결된 동일 엔티티 식별자, 최신 속성, 공식 클러스터 및 파생된 `primary_frn`을 반환합니다.
- **공식 관계와 추론 관계의 분리:** FCC Form 499 및 BDC의 공식 동일 엔티티 관계를 이름 매칭 또는 SEC Exhibit 21 기반 추론 링크(`inferred_links`)와 엄격히 분리하여 둘을 결코 혼동하지 않습니다.
- **시점 기반 `asOf` 범위 지정:** 모든 간선과 소속 관계에 반열린 유효 구간(`valid_from`부터 `valid_to`까지)을 평가하여 과거 특정 날짜에 유효했던 정확한 신고자 그래프를 재구성합니다.
- **기업 계열 집계 (`familyRollup`):** 엔티티 클러스터와 독립적으로 지주, 모회사, 자회사 및 관리 관계를 검사하면서 모든 원본 표시 이름과 고유 구성원 수를 보존합니다.
- **브랜드 FRN 유틸리티 (`toFRN`, `isFRN`, `pickPrimaryFRN`):** 10자리 FCC Registration Numbers를 검증하고 앞자리를 0으로 채우며, 최근 Form 499 신고 내역에서 기본 FRN을 선택합니다.
- **데이터베이스 빌드 SDK (`@mailwoman/filer/sdk/*`):** FCC Form 499 신고자 레코드, BDC 제공업체 목록 및 SEC Exhibit 21 공시 자료를 출처가 추적되는 봉인된 SQLite 크로스워크 `filer.db`로 수집합니다.

## 데이터 출처

원본 레코드는 Federal Communications Commission(Form 499 Filer Database 및 Broadband Data Collection Provider List)과 US Securities and Exchange Commission(EDGAR Exhibit 21)이 공개한 미국 정부 공시 자료에서 가져옵니다.

## 라이선스

`AGPL-3.0-only OR LicenseRef-Commercial` 이중 라이선스로 제공됩니다. 상용 라이선스는 AGPL 소스 코드 공개 의무를 면제합니다 — 자세한 내용은 [mailwoman.post/license](https://mailwoman.post/license)를 참조하세요.
