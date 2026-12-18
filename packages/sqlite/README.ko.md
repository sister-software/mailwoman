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

# @mailwoman/sqlite

Node.js 내장 `node:sqlite` 기반의 타입 지정 [Kysely](https://kysely.dev/) 클라이언트와 읽기 전용 데이터베이스 아티팩트를 위한 원자적 빌드 및 봉인 라이프사이클을 제공합니다.

## 설치

```sh
npm install @mailwoman/sqlite
```

Node.js `^24.22.3 || >=26.13.1`이 필요합니다.

## 빠른 시작

```ts
import { DatabaseClient } from "@mailwoman/sqlite/client"

interface PlacesDatabase {
	places: { id: number; name: string }
}

using db = DatabaseClient.temp<PlacesDatabase>()

await db.schema
	.createTable("places")
	.addColumn("id", "integer", (col) => col.primaryKey())
	.addColumn("name", "text", (col) => col.notNull())
	.execute()

await db.insertInto("places").values({ id: 1, name: "Paris" }).execute()
const place = await db.selectFrom("places").selectAll().where("id", "=", 1).executeTakeFirst()
console.log(place?.name) // "Paris"
```

영구 데이터베이스를 사용하려면 `new DatabaseClient<PlacesDatabase>(path)`에 파일 경로를 전달하고, 인메모리 연결에는 `DatabaseClient.temp()`를 사용하세요.

## 빌드된 아티팩트 열기

`openBuiltClient`로 읽기 전용 데이터베이스 아티팩트를 엽니다:

```ts
import { openBuiltClient } from "@mailwoman/sqlite/sealed"

using db = await openBuiltClient<PlacesDatabase>("/data/places.db")
const places = await db.selectFrom("places").selectAll().execute()
```

`openBuiltClient`는 기본적으로 읽기 전용으로 엽니다. 봉인되지 않은 스테이징 파일에 쓸 때는 `{ write: true }`를 전달하세요. 봉인된 아티팩트는 쓰기 시 `SealedArtifactError`로 거부합니다. `Symbol.dispose`가 연결을 동기적으로 닫으므로 반환된 클라이언트는 항상 `using`으로 관리하세요.

## 원자적 빌드 및 봉인

절반만 쓰인 파일이 노출되지 않도록 대체 데이터베이스를 구축하려면 `@mailwoman/sqlite/sealed/build`의 `buildSealedArtifact()`를 사용하세요:

1. 대상 경로 옆의 임시 스테이징 데이터베이스에 행을 적재합니다.
2. `finish` 콜백을 실행해 인덱스를 생성하고 메타데이터를 기록하며 행을 검증합니다.
3. vacuum을 수행하고 WAL(write-ahead log) 체크포인트를 실행한 뒤 권한을 `0444`로 설정하고 완성된 파일을 대상 위치로 교체합니다.

## 직접 SQLite 프리미티브

Kysely의 타입 지정 쿼리 및 스키마 빌더와 함께 `DatabaseClient`는 pragma와 가상 테이블용 `exec()`, 동기 준비된 구문용 `prepare()`, 사용자 지정 SQLite 함수 등록용 `function()`을 제공합니다. 추가 하위 경로는 배치 쓰기(`./batched`), 스키마 인트로스펙션(`./introspection`), `SQLiteLookup` 기본 클래스(`./lookup`)를 제공합니다.

## 관련 패키지

- [`@mailwoman/resolver-wof-sqlite`](https://www.npmjs.com/package/@mailwoman/resolver-wof-sqlite) — 이 클라이언트를 기반으로 구축된 Who's On First SQLite 조회 패키지
- [Mailwoman 문서](https://mailwoman.post)

## 라이선스

`AGPL-3.0-only OR LicenseRef-Commercial` 이중 라이선스로 제공됩니다. 상용 라이선스를 사용하면 AGPL 소스 공개 의무가 면제됩니다 — 자세한 내용은 [mailwoman.post/license](https://mailwoman.post/license)를 참조하세요.
