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

# @mailwoman/resolver-wof-sqlite

Node.js용 고속 SQLite [Who's On First](https://whosonfirst.org/) 지명 사전 백엔드입니다. FTS5, R*Tree 경계 상자 및 후보 테이블로 장소 쿼리를 해석하며, FST v7 장소 매처, 폴리곤 포함 판정, 역지오코딩 및 키 기반 주소 지점 리더를 포함합니다.

## 설치

```sh
npm install @mailwoman/resolver-wof-sqlite
```

내장 `node:sqlite`를 사용하기 위해 Node.js 22 이상이 필요합니다.

## 빠른 시작

```ts
import { WOFSQLitePlaceLookup } from "@mailwoman/resolver-wof-sqlite"

using lookup = new WOFSQLitePlaceLookup({
	databasePath: "/path/to/whosonfirst-data-admin-us-latest.db",
	buildFTS: true,
})

const candidates = await lookup.findPlace({
	text: "Springfield",
	placetype: "locality",
	country: "US",
})

for (const place of candidates) {
	console.log(place.id, place.name, place.lat, place.lon, place.score)
}
```

## 다중 데이터베이스 라우팅 및 지리 필터

데이터베이스 경로 배열을 전달해 행정 데이터베이스와 우편 데이터베이스를 하나의 연결에 연결할 수 있습니다. 쿼리는 파생된 스키마 이름(`admin_*`, `postalcode_*`)을 기준으로 placetype에 따라 자동 라우팅되며, `schemaName`과 `placetypes` 항목을 명시적으로 지정할 수도 있습니다.

```ts
using lookup = new WOFSQLitePlaceLookup({
	databasePath: ["/data/whosonfirst-data-admin-us-latest.db", "/data/whosonfirst-data-postalcode-us-latest.db"],
})

const near = await lookup.findPlace({
	text: "Springfield",
	placetype: "locality",
	near: { lat: 39.78, lon: -89.65, maxDistanceKm: 200 },
})
```

거리 가중치와 선택적 반경 제한을 위해 `near`로 결과를 필터링하거나, R*Tree 경계 상자 교차 검색을 위해 `bbox`를 전달할 수 있습니다. 일반 쿼리 토큰은 구문 일치를 수행하며, 끝에 `*`를 붙이면 FTS5 접두사 검색(예: `"902*"`)을 실행합니다.

## FTS5 인덱스 구축

원본 Who's On First SQLite 배포본에는 FTS5 인덱스가 포함되어 있지 않습니다. `mailwoman gazetteer build fts <path>` 또는 코드를 통해 `place_search`와 `place_bbox`를 한 번 구축하세요:

```ts
import { DatabaseSync } from "node:sqlite"

import { buildPlaceSearchFTS } from "@mailwoman/resolver-wof-sqlite/fts"

using db = new DatabaseSync("/path/to/wof.db")
const { created, indexedRows } = buildPlaceSearchFTS(db)
```

`WOFSQLitePlaceLookup`은 생성 시 `spr` 테이블을 가진 모든 데이터베이스에 `place_search` 테이블과 라우팅 가능한 스키마 이름이 함께 존재하는지 확인하며, 조용히 빈 결과를 반환하는 대신 즉시 오류를 발생시킵니다.

## 추가 기능

| 내보내기 / 하위 경로                                       | 역할                                                                 |
| ---------------------------------------------------------- | -------------------------------------------------------------------- |
| `WOFCandidateTableLookup`                                  | 사전 구축된 후보 테이블에 대한 단일 프로브 조회                      |
| `WOFReverseGeocoder`                                       | 점-폴리곤 포함 및 경계 상자 기반 역지오코딩                          |
| `WOFPolygonStore` (`./polygon-store`)                      | 캐시된 GeoJSON 폴리곤 지오메트리 조회 및 `containsPoint`             |
| `placesIntersecting` (`./extent`)                          | 포함 비율을 제공하는 경계 상자 및 폴리곤 범위 교차 조회              |
| `resolvePlacePopulations` (`./population`)                 | 연도 출처 정보를 포함한 표준 인구 조회                               |
| `@mailwoman/resolver-wof-sqlite/fst`                       | 오프라인 자동 완성과 디코더 사전 확률을 위한 FST v7 리더 및 직렬화기 |
| `@mailwoman/resolver-wof-sqlite/address/keys/point-lookup` | Node, 브라우저, Worker에서 공유되는 비동기 키 기반 주소 지점 리더    |

각 `WOFSQLitePlaceLookup`은 직렬화된 `node:sqlite` 연결 하나를 소유합니다. 동시 처리 서버에서는 워커나 풀 슬롯마다 하나의 조회 인스턴스를 생성하세요.

## 데이터 출처 표기

Who's On First 데이터는 [CC-BY 4.0](https://creativecommons.org/licenses/by/4.0/) 라이선스를 따릅니다. 해석된 Who's On First 결과를 표시하는 애플리케이션은 다음과 같은 출처 표기를 포함해야 합니다:

> 장소 데이터 출처: [Who's On First](https://whosonfirst.org/) © Mapzen 및 기여자, CC-BY 4.0.

## 관련 패키지

- [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver) — 트리 수준 순위 지정 및 일관성 엔진
- [`@mailwoman/resolver-wof-wasm`](https://www.npmjs.com/package/@mailwoman/resolver-wof-wasm) — 브라우저용 WebAssembly 대응 패키지
- [`@mailwoman/sqlite`](https://www.npmjs.com/package/@mailwoman/sqlite) — 타입이 지정된 Kysely SQLite 클라이언트
- [Mailwoman 문서](https://mailwoman.post)

## 라이선스

`AGPL-3.0-only OR LicenseRef-Commercial` 이중 라이선스입니다. 상용 라이선스는 AGPL 소스 공개 의무를 면제합니다 — 자세한 내용은 [mailwoman.post/license](https://mailwoman.post/license)를 참고하세요. Who's On First 데이터는 별도로 CC-BY 4.0 라이선스가 적용됩니다.
