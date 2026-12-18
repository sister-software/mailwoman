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

# @mailwoman/fastify

단 한 번의 플러그인 등록만으로 모든 Fastify 5 앱에 로컬 주소 파싱, 지오코딩 및 POI 검색 기능을 추가하세요 — 외부 지오코딩 서비스가 필요하지 않습니다.

`@mailwoman/fastify`를 등록하면 [`@mailwoman/api`](https://www.npmjs.com/package/@mailwoman/api)와 일치하는 `/parse`, `/geocode`, `/poi`, `/health` 라우트가 마운트되며, 직접 프로그래밍 호출을 위한 타입이 지정된 `fastify.mailwoman` 데코레이터도 함께 제공됩니다.

## 설치

```sh
npm install @mailwoman/fastify fastify
```

## 빠른 시작

```ts
import mailwomanFastify from "@mailwoman/fastify"
import Fastify from "fastify"

const app = Fastify()
await app.register(mailwomanFastify, {
	prefix: "/geo",
	candidateDatabasePath: "/data/wof/candidate.db",
})
await app.listen({ port: 8080 })
```

```sh
curl -sX POST http://localhost:8080/geo/geocode \
  -H "content-type: application/json" \
  -d '{"address":"350 5th Ave, New York, NY 10118"}'
```

## 라우트

모든 라우트는 `@mailwoman/api`와 요청 및 응답 스키마를 공유합니다:

| 라우트          | 본문 / 쿼리                | 응답                                                                 |
| --------------- | -------------------------- | -------------------------------------------------------------------- |
| `POST /parse`   | `{ address, input_mode? }` | 파싱된 구성 요소와 트리(`debug`는 `null`)                            |
| `GET /parse`    | `?address=`                | `POST /parse`와 동일                                                 |
| `POST /geocode` | `{ address, input_mode? }` | `GeocodeResult`(좌표, 해석 계층, 행정 계층 구조, 순위가 매겨진 후보) |
| `POST /poi`     | `{ query }`                | POI 의도 및 결과(`poiDatabasePath`가 설정되지 않은 경우 `501`)       |
| `GET /health`   | —                          | `{ status, uptime_s, version }`                                      |

`address` 또는 `query` 입력이 누락되었거나 공백인 경우 `400 { error, detail }`로 응답합니다.

## 프로그래밍 데코레이터

Fastify 핸들러 어디에서나 동일한 엔진을 직접 호출할 수 있습니다:

```ts
const parsed = await app.mailwoman.parse("350 5th Ave, New York, NY 10118")
const geo = await app.mailwoman.geocode("Paris", { defaultCountry: "US" })
const poi = await app.mailwoman.poi("coffee near Union Square")
```

`geocode(text, options?)`는 호출별 요청 옵션을 지원합니다:

| 옵션             | 타입                                        | 효과                                          |
| ---------------- | ------------------------------------------- | --------------------------------------------- |
| `inputMode`      | `"auto"`, `"formatted"` 또는 `"fragmented"` | 파싱 중 사용되는 입력 형식                    |
| `bias`           | `Array<{ lat, lon, weight? }>`              | 리졸버가 인근 후보를 우선 선택하는 좌표 지점  |
| `parentPlace`    | `{ id, source, strength }`                  | 이 쿼리의 모든 조회 범위를 제한하는 상위 장소 |
| `defaultCountry` | ISO 3166-1 alpha-2 코드                     | 이 단일 호출에만 적용되는 국가 필터           |

## 플러그인 옵션

플러그인은 첫 번째 요청 시 엔진을 지연 초기화하고 Fastify가 종료될 때 자동으로 닫습니다.

| 옵션                    | 타입               | 용도                                                                                                      |
| ----------------------- | ------------------ | --------------------------------------------------------------------------------------------------------- |
| `candidateDatabasePath` | `string`           | `candidate.db` 경로. `$MAILWOMAN_DATA_ROOT` 아래 설치된 레이어 전반에서 전체 지오코딩 세션을 활성화합니다 |
| `resolveDatabasePath`   | `string`           | 후보 지명 사전이 결과를 해석하지 못할 때 사용하는 WOF 행정 데이터베이스 폴백                              |
| `poiDatabasePath`       | `string`           | `poi.db` 경로. `POST /poi`와 `app.mailwoman.poi`를 활성화합니다                                           |
| `locale`                | `string`           | 이 등록에 사용할 가중치 로캘을 고정합니다(여러 로캘이 필요하면 별도 접두사로 두 번 등록하세요)            |
| `prefix`                | `string`           | `"/geo"`와 같은 라우트 접두사                                                                             |
| `pipeline`              | `InjectedPipeline` | 사전 빌드된 파싱 함수 또는 테스트 더블. 가중치 로드를 건너뛰며 수명 주기는 호출자가 직접 관리합니다       |

`candidateDatabasePath`와 `resolveDatabasePath`를 모두 생략하면 플러그인은 가중치 전용 모드로 실행됩니다. `/parse`는 오프라인으로 동작하고 `/geocode`는 `lat`과 `lon`이 `null`로 설정된 파싱된 구성 요소를 반환합니다.

## 라이선스

`AGPL-3.0-only OR LicenseRef-Commercial` 이중 라이선스로 제공됩니다. 상용 라이선스는 AGPL 소스 코드 공개 의무를 면제합니다 — 자세한 내용은 [mailwoman.post/license](https://mailwoman.post/license)를 참조하세요.
