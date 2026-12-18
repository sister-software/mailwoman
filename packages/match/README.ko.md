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

# @mailwoman/match

조합 가능한 **블로킹, 스코어링, 클러스터링** 프리미티브로 정제되지 않은 데이터셋 전반의 레코드를 매칭하고 중복을 제거합니다. 해석된 좌표를 이름 및 식별자와 함께 비교하므로 주소 문자열이 달라도 같은 위치의 레코드를 연결할 수 있습니다.

## 설치

```sh
npm install @mailwoman/match
```

## 빠른 시작

```ts
import {
	DEFAULT_DISTANCE_LEVELS,
	block,
	cluster,
	distanceComparison,
	exactKey,
	geoCellKey,
	scorePair,
	similarityComparison,
} from "@mailwoman/match"

const { pairs } = block(records, [geoCellKey((r) => r.coordinate), exactKey((r) => r.postalCode)])

const model = {
	lambda: 0.01,
	comparisons: [
		distanceComparison({ name: "distance", extract: (r) => r.coordinate, levels: DEFAULT_DISTANCE_LEVELS }),
		similarityComparison({
			name: "name",
			extract: (r) => r.name,
			levels: [
				{ label: "exact", minSimilarity: 1, m: 0.8, u: 0.01 },
				{ label: "high", minSimilarity: 0.88, m: 0.15, u: 0.03 },
				{ label: "different", minSimilarity: 0, m: 0.05, u: 0.96 },
			],
		}),
	],
}

const links = pairs.map(([a, b]) => ({ a, b, weight: scorePair(model, a, b).weight }))
const groups = cluster(records, links, { threshold: 2, linkage: "average" })
```

## 파이프라인 단계

- **블로킹** — `block()`, `geoCellKey()`, `exactKey()`, `conjunction()`이 중복 제거된 후보 쌍을 생성하며, 과도하게 큰 블록을 `droppedBlocks`로 노출합니다.
- **스코어링** — `scorePair()`, `decide()`, `jaroWinkler()`, `nameSimilarity()`, `distanceComparison()`, `spatialComparison()`이 필드별 Fellegi-Sunter 로그 우도 가중치와 일치 확률을 계산합니다.
- **레이블 없는 보정** — `estimateParameters()`가 기댓값 최대화(EM)로 `m`/`u` 가중치를 추정하고, `buildTermFrequencyTable()` + `withTermFrequency()`가 희귀 값의 가중치를 자동으로 높입니다.
- **클러스터링 및 학습 모델** — `cluster()`는 union-find(`"single"`)와 평균 연결(`"average"`)을 지원하고, `representative()`는 대표 레코드를 선택하며, `trainGBT()` + `gbtScore()`는 경량 그래디언트 부스티드 트리를 제공합니다.

이 프리미티브를 기반으로 구성된 즉시 사용 가능한 CSV-to-GeoJSON 파이프라인은 [`@mailwoman/entity-resolution`](https://www.npmjs.com/package/@mailwoman/entity-resolution)을 사용하세요. 결정론적 정확 일치 조인에는 [`@mailwoman/address-id`](https://www.npmjs.com/package/@mailwoman/address-id)를, 필드 정규화에는 [`@mailwoman/record`](https://www.npmjs.com/package/@mailwoman/record)를 함께 사용할 수 있습니다.

## 라이선스

`AGPL-3.0-only OR LicenseRef-Commercial` 이중 라이선스가 적용됩니다. 상용 라이선스는 AGPL 소스 코드 공개 의무를 면제합니다 — 자세한 내용은 [mailwoman.post/license](https://mailwoman.post/license)를 참조하세요.
