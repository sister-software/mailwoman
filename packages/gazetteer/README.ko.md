<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-active.svg" alt="한국어"></a>
</p>

# @mailwoman/gazetteer

Who's On First (WOF) 레코드를 읽고, 지명 유형의 세분화 수준을 비교하며, 다중 분기 행정 계층 구조를 탐색하고, Mailwoman의 지오코더를 구동하는 지리 레이어를 구축합니다.

런타임 SQLite 지명 조회는 [`@mailwoman/resolver-wof-sqlite`](https://www.npmjs.com/package/@mailwoman/resolver-wof-sqlite)를 참고하세요. 주소 구간 해석은 [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver)를 참고하세요.

## 설치

```sh
npm install @mailwoman/gazetteer
```

Node.js `^24.22.3 || >=26.13.1`이 필요합니다.

## 빠른 시작

### 지명 유형 비교

```ts
import {
	isAtLeastAsSpecific,
	isStrictlyFiner,
	placetypeSpecificity,
} from "@mailwoman/gazetteer/whosonfirst/placetypes/specificity"

isStrictlyFiner("locality", "region") // true
isAtLeastAsSpecific("locality", "locality") // true
placetypeSpecificity("custom") // null
```

세분화 순위가 높을수록 더 작은 지리 단위를 나타냅니다. 두 비교 도우미 모두 지명 유형 중 하나라도 순위가 매겨져 있지 않으면 `null`을 반환합니다.

### 로컬 WOF 레코드 읽기

```ts
import { readWOFFeature, resolveWOFDataDir } from "@mailwoman/gazetteer/whosonfirst/extract-repo"

const dataDir = await resolveWOFDataDir("/data/wof-repos", "admin", "US")

if (dataDir === null) {
	throw new Error("The US administrative repository is missing")
}

const feature = await readWOFFeature(85977539, [dataDir])

if (feature !== null) {
	console.log(feature.properties["wof:name"], feature.properties["wof:placetype"])
}
```

`pluckPlacetypeSpec`과 핵심 레코드 타입(`WOFFeature`, `WOFProperties`, `ParsedWOFPlacetype`)은 패키지 루트와 `@mailwoman/gazetteer/whosonfirst/placetypes/admin` 모두에서 내보냅니다.

### 다중 분기 계층 구조 탐색

```ts
import { agreedHierarchyAncestors, hierarchyAncestorsInAnyBranch } from "@mailwoman/gazetteer/whosonfirst/hierarchy"

const branches = [
	{ country_id: 1, region_id: 2, county_id: 3, locality_id: 5 },
	{ country_id: 1, region_id: 2, county_id: 4, locality_id: 5 },
]

agreedHierarchyAncestors(5, branches) // [2, 1]
hierarchyAncestorsInAnyBranch(5, branches) // Map { 1 => "country", 2 => "region", 3 => "county", 4 => "county" }
```

## 지명 사전 데이터베이스 구축

`@mailwoman/gazetteer/tools/*` 아래의 빌드 파이프라인은 [`mailwoman`](https://www.npmjs.com/package/mailwoman) CLI를 통해 제공됩니다:

| 명령어                                | 용도                                                                                |
| ------------------------------------- | ----------------------------------------------------------------------------------- |
| `mailwoman gazetteer inspect sync`    | 설정된 루트 아래에 Who's On First 데이터 저장소를 복제하거나 갱신합니다.            |
| `mailwoman gazetteer build admin`     | WOF, Overture 및 GeoNames 행정 데이터를 수집, 보강, 색인화하고 검증합니다.          |
| `mailwoman gazetteer build candidate` | 행정 및 보조 레이어로부터 후보 데이터베이스를 구축합니다.                           |
| `mailwoman gazetteer build fts`       | SQLite 전문 검색 색인을 구축합니다.                                                 |
| `mailwoman gazetteer build fst`       | 간결한 FST v7 유한 상태 이름 색인(전체 형식 및 디코더 전용 경량 형식)을 구축합니다. |
| `mailwoman gazetteer verify`          | 구축된 지명 사전 데이터베이스를 매니페스트 및 구조 검사로 검증합니다.               |

구축된 데이터베이스가 저장될 위치를 지정하려면 `MAILWOMAN_DATA_ROOT`를 설정하세요.

## 데이터 출처

이 패키지는 코드만 배포합니다. 구축된 지명 사전 데이터베이스는 Who's On First, GeoNames, Overture Maps를 비롯한 업스트림 공개 데이터셋을 결합하며, 각 데이터셋의 라이선스 및 출처 표기 요구 사항은 모든 데이터베이스의 `layer_manifest`에 기록됩니다.

## 관련 패키지

- [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver)는 파싱된 주소 구간을 지명 사전 후보와 대조하여 해석합니다.
- [`@mailwoman/resolver-wof-sqlite`](https://www.npmjs.com/package/@mailwoman/resolver-wof-sqlite)는 Node.js에서 SQLite 지명 데이터베이스를 조회합니다.
- [`@mailwoman/resolver-wof-wasm`](https://www.npmjs.com/package/@mailwoman/resolver-wof-wasm)은 브라우저용 SQLite 백엔드를 제공합니다.
- [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex)는 국가별 참조 데이터와 주소 표기 규칙을 제공합니다.

## 라이선스

`AGPL-3.0-only OR LicenseRef-Commercial` 이중 라이선스가 적용됩니다. 상업용 라이선스는 AGPL 소스 코드 공개 의무를 면제합니다 — [mailwoman.post/license](https://mailwoman.post/license)를 참고하세요.
