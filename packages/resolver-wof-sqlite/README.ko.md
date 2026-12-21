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

# @mailwoman/resolver-wof-sqlite

Node.js용 고속 SQLite [Who's On First](https://whosonfirst.org/) 지명 사전 백엔드입니다. FTS5, R*Tree 경계 상자 및 후보 테이블로 장소 쿼리를 해석하며, FST v7 장소 매처, 폴리곤 포함 판정, 역지오코딩 및 키 기반 주소 지점 리더를 포함합니다.

## 설치

```sh
npm install @mailwoman/resolver-wof-sqlite
```

내장 `node:sqlite`를 사용하기 위해 Node.js 22 이상이 필요합니다.

## 빠른 시작

```ts
import { WOFCandidateTableLookup } from "@mailwoman/resolver-wof-sqlite"

using lookup = new WOFCandidateTableLookup({
	databasePath: "/path/to/candidate.db",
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

## 지리 필터 및 오타 복구

`WOFCandidateTableLookup`은 단일 `candidate.db` 파일에서 행정 지명, 외래 지명, 우편 도시 별칭 및 우편번호를 조회하며 `candidate_del1` 오타 복구와 선택적 `near`/`bbox` 필터링을 제공합니다.

```ts
const near = await lookup.findPlace({
	text: "Springfield",
	placetype: "locality",
	near: { lat: 39.78, lon: -89.65, maxDistanceKm: 200 },
})
```

## 역지오코딩용 `place_bbox` 인덱스 구축

원본 Who's On First SQLite 배포본에는 `place_bbox` R*Tree 인덱스가 포함되어 있지 않습니다. `mailwoman gazetteer build admin`이 이를 자동으로 생성하며, 코드를 통해 직접 구축할 수도 있습니다:

```ts
import { buildPlaceSearchFTS } from "@mailwoman/resolver-wof-sqlite/fts"
import { DatabaseClient } from "@mailwoman/sqlite/client"

using db = new DatabaseClient("/path/to/admin-global-priority.db")
const { created, indexedRows } = buildPlaceSearchFTS(db)
```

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

각 `WOFCandidateTableLookup`은 직렬화된 `node:sqlite` 연결 하나를 소유합니다. 동시 처리 서버에서는 워커나 풀 슬롯마다 하나의 조회 인스턴스를 생성하세요.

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
