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

# @mailwoman/entity-resolution

해석된 좌표와 구조화된 식별자를 사용하여 정제되지 않은 연락처 및 조직 데이터셋의 중복을 제거하고 연결합니다. 표 형식 행을 수집하고 보정된 스코어러로 블로킹, 스코어링, 클러스터링 전체 파이프라인을 실행한 뒤, 대표 엔티티를 GeoJSON 또는 대화형 지도로 내보낼 수 있습니다.

## 설치

```sh
npm install @mailwoman/entity-resolution
```

## 빠른 시작

```ts
import { ingestRows, resolveEntities, toGeoJSON } from "@mailwoman/entity-resolution"

const records = await ingestRows(
	rows,
	{ organization: "Provider Name", address: ["Street Address", "City", "State", "ZIP"] },
	{ geocodeAddress }
)

const { entities, candidatePairs, droppedBlocks } = resolveEntities(records)
const featureCollection = toGeoJSON(entities)
```

블로킹이 실행되기 전에 좌표가 연결되도록 `ingestRows()`에 `geocodeAddress`를 전달하세요. `resolveEntities()`는 동기적으로 실행되며 `toGeoJSON()`으로 내보낼 때 지오코딩되지 않은 엔티티는 건너뜁니다.

## 파이프라인 기본값

- **지오 우선 블로킹** — 인접 셀로 확장된 공간 그리드 셀을 정규화된 주소, 전화번호, 이메일 키와 결합합니다.
- **보정된 스코어링** — 사전 학습된 그래디언트 부스티드 트리 모델(`DEDUP_GBT_MODEL`)이 권장 로짓 임곗값(`DEDUP_GBT_META.recommendedThreshold`)으로 기본 활성화되어 제공되며, 레이블 없는 Fellegi-Sunter EM 및 용어 빈도 가중치도 함께 지원합니다.
- **클러스터 및 내보내기** — 단일 연결 또는 평균 연결 클러스터링, 데이터셋 간 `reconcile()`, `toGeoJSON()`, 그리고 `toMapHTML()`을 통한 독립형 MapLibre HTML 내보내기를 제공합니다.

## CLI 사용법

[`mailwoman`](https://www.npmjs.com/package/mailwoman) CLI에서 엔티티 레졸루션을 실행합니다:

```sh
mailwoman registry run --sources config.json --out entities.geojson
mailwoman registry run --sources source-a.json --reconcile source-b.json
```

더 낮은 수준의 구성 요소는 [레코드 매칭 가이드](https://mailwoman.post/guides/match-records), [`@mailwoman/match`](https://www.npmjs.com/package/@mailwoman/match), [`@mailwoman/record`](https://www.npmjs.com/package/@mailwoman/record), [`@mailwoman/address-id`](https://www.npmjs.com/package/@mailwoman/address-id)를 참고하세요.

## 라이선스

`AGPL-3.0-only OR LicenseRef-Commercial` 이중 라이선스가 적용됩니다. 상용 라이선스는 AGPL 소스 코드 공개 의무를 면제합니다 — 자세한 내용은 [mailwoman.post/license](https://mailwoman.post/license)를 참조하세요.
