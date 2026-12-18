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

# @mailwoman/dossier

부동산 기록, 공간 레이어 측정값, 사업자 제공 가능 여부 신고서를 조합해 감사 가능한 특정 시점(point-in-time) 건물 도시에(dossier)를 구성합니다. 모든 결론은 근거가 되는 출처 기록을 인용하며, 모든 공백은 이를 해소하는 데 필요한 기록과 짝지어진 명시적 미해결 질문으로 드러납니다.

## 설치

```sh
npm install @mailwoman/dossier
```

Node.js `^24.22.3 || >=26.13.1`이 필요합니다.

## 빠른 시작

```ts
import { buildDossier, renderReport, reportLines, validateRecords, type DossierRecords } from "@mailwoman/dossier"

const records: DossierRecords = {
	sources: [
		{
			id: "permit-2025",
			publisher: "City Buildings Department",
			title: "Building permit",
			url: null,
			observedAt: "2025-05-10",
			availableAt: "2025-05-12",
			retrievedAt: "2026-01-15",
		},
	],
	entities: [
		{
			id: "building:harbor-house",
			kind: "building",
			label: "Harbor House",
			externalIDs: [],
		},
	],
	aliases: [],
	containment: [],
	claims: [],
	counts: [],
	events: [],
	relations: [],
	windows: [],
	availability: [],
	readings: [],
	filings: [],
}

const issues = validateRecords(records)
const dossier = buildDossier(records, { asOf: "2025-06-30" })
const lines = reportLines(dossier)
const markdown = renderReport(dossier)
```

## 주요 기능

- **엄격한 `asOf` 채택:** 출처의 `availableAt` 날짜를 기준으로 기록을 엄격하게 채택하므로 과거 시점 도시에에 기준일 이후 공개된 정보가 누출되지 않습니다.
- **사전 검증 (`validateRecords`):** 도시에를 생성하기 전에 끊어진 엔티티·출처·주장 참조, 중복 ID, 잘못된 ISO 날짜, 범위를 벗어난 좌표를 잡아내며, 누락된 가용 날짜나 명시되지 않은 출처를 경고로 표시합니다.
- **출처 기반 주장 및 파생:** 여덟 개의 독립된 축에 걸쳐 관측·파생·추론 주장을 추적하며, 모든 선행 주장이 채택된 경우에만 파생 주장을 채택합니다.
- **배치 및 레이어 측정값:** 명시적 건물 주체 또는 채택된 영역 소속(`census-block:<GEOID>`, H3 셀, 우편번호)을 통해 공간 레이어 측정값을 연결하며, 일치하지 않는 측정값은 `unplaced` 아래에 나열합니다.
- **서비스 가능성 예외 분석 (`explainCheck`):** 조사된 부재와 `source_present` 미확인 상태를 구분하고, 뒷받침·충돌·누락 증거가 포함된 구조화 가설(`identity`, `access`, `capacity`, `installation`, `route`)을 구성합니다.
- **인용 보고서 (`reportLines`, `renderReport`):** 타입이 지정된 행 기록(`conclusion`, `absence`, `question`, `guidance`, `derivation`, `source`)과 함께 모든 결론이 채택된 출처를 인용하는 Markdown을 생성합니다.

## 라이선스

`AGPL-3.0-only OR LicenseRef-Commercial` 듀얼 라이선스입니다. 상용 라이선스를 사용하면 AGPL 소스 공개 의무가 면제됩니다. 자세한 내용은 [mailwoman.post/license](https://mailwoman.post/license)를 참고하세요.
