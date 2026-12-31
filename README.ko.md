<p align="center">
  <a href="./README.md"><img src="docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="docs/static/img/badges/lang-ko-active.svg" alt="한국어"></a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/static/img/mailwoman-seal-magenta.svg">
    <img src="docs/static/img/mailwoman-seal-navy.svg" alt="" width="96" height="96">
  </picture>
</p>

<h1 align="center">Mailwoman</h1>

<p align="center"><strong>완전 오프라인 환경에서 주소를 파싱하고, 지오코딩하고, 매칭합니다.</strong></p>

<p align="center">
  <a href="https://www.npmjs.com/package/mailwoman"><img alt="npm version" src="https://img.shields.io/npm/v/mailwoman?color=ff00b0&label=npm"></a>
  <a href="https://github.com/sister-software/mailwoman/actions/workflows/test.yml"><img alt="Tests" src="https://img.shields.io/github/actions/workflow/status/sister-software/mailwoman/test.yml?branch=main&label=tests"></a>
  <a href="https://www.bestpractices.dev/projects/13577"><img alt="OpenSSF Best Practices" src="https://www.bestpractices.dev/projects/13577/badge"></a>
  <img alt="license" src="https://img.shields.io/npm/l/mailwoman?color=663399">
  <img alt="node version" src="https://img.shields.io/node/v/mailwoman?color=339933">
</p>

<p align="center">
  <a href="https://mailwoman.post/demo"><strong>라이브 데모</strong></a> ·
  <a href="https://mailwoman.post/developers">개발자</a> ·
  <a href="https://mailwoman.post/start">시작하기</a> ·
  <a href="https://mailwoman.post/pricing">요금제</a>
</p>

<p align="center">
  <img src="docs/static/img/readme-terminal.svg" alt="터미널 세션: npx mailwoman parse가 자유 형식 주소를 구조화된 JSON 구성 요소로 변환하는 모습" width="760">
</p>

Mailwoman은 다국어 주소 파싱, 지오코딩 및 레코드 매칭을 위한 오프라인 주소 인텔리전스 플랫폼입니다. 비정형 국제 주소를 구조화된 필드(건물 번호, 동·호수, 도로명, 도시, 시/도, 우편번호, 국가)로 변환하고, 국가 또는 프라이빗 주소 대장이 제공되는 지역에서는 건물 지붕(루프톱)과 출입구 수준까지 좌표를 산출하며, 조회당 요금이나 제3자 API 없이 자체 인프라 내부에서 중복 주소 레코드를 매칭합니다.

단일 npm 패키지에 라틴 및 한중일(CJK) 문자 체계의 215개 이상 지역을 지원하는 ~22 MiB 양자화 글로벌 모델이 번들되어 있습니다. Node.js, 격리된 컨테이너, 브라우저(~22 MiB 모델을 불러오는 ~122 KiB Rust WebAssembly SIMD 커널 기반)에서 로컬로 실행되며, 128 GB 검색 클러스터나 수 기가바이트 규모의 libpostal 설치 없이도 로컬 SQLite 데이터 레이어만으로 1 GB 미만의 RAM에서 전 세계 지오코딩을 처리합니다.

```sh
npx mailwoman parse "1600 Amphitheatre Parkway, Mountain View, CA 94043"
```

## 팀의 역할에 맞춘 설계

- **물류 및 운영 관리자:** 배차 및 경로 계획을 시작하기 전에 배송 실패 요인을 차단합니다. 복잡한 운송장 주소에서 상호명, 아파트 동·호수, 배송 메모를 분리하고, 출고 전에 사서함과 정밀도가 낮은 폴백 좌표를 식별하며, 자체 거점 테이블을 로컬에 마운트해 경유지당 추가 비용 없이 일일 배송 목록을 지오코딩합니다.
- **경영진 및 보안 책임자:** 예측하기 어려운 조회당 지오코딩 비용, 30일 좌표 삭제 조항, 외부 고객 데이터 하위 처리자를 단일 법인당 정액 라이선스로 대체합니다. 외부로의 고객 데이터 전송 없이 보강된 좌표를 자체 데이터 웨어하우스에 영구 보관합니다.
- **공공 서비스 제공 기관:** 지자체 및 국가 주소 대장을 오프라인으로 감사하고, 증분 변경분 피드를 게시하며, 격리된 네트워크 내부에서 표준 OGC GIS 엔드포인트를 제공하고, 시민 레코드를 외부 클라우드로 전송하지 않고 데이터셋 라이선스 문서를 자동으로 생성합니다.
- **주소 데이터를 다루는 개발자:** 하나의 경량 스택(~22 MiB 모델 및 1 GB 미만 RAM SQLite 데이터 레이어)으로 Node.js, Cloudflare Workers, 브라우저 환경에 배포하고, 로컬에서 중복 레코드를 매칭하거나 기존 Nominatim, Photon, libpostal 클라이언트를 드롭인 로컬 HTTP 서버로 바로 연결합니다.

## 설치

```sh npm2yarn
npm install mailwoman
```

이 명령은 CLI, 신경망 런타임 및 라틴·CJK 문자 체계를 지원하는 ~22 MiB 글로벌 모델을 함께 설치합니다. 좌표 산출이 필요한 경우 `@mailwoman/resolver-wof-sqlite`를 추가하고 `mailwoman data pull`로 로컬 지리 데이터 레이어를 내려받으십시오.

> [!IMPORTANT]
> Node.js `^24.24 || >=26.15.1` 버전이 필요합니다.

## CLI

```sh
# Parse an address into components
mailwoman parse "350 5th Ave, New York, NY 10118"

# Other output formats
mailwoman parse "350 5th Ave, New York, NY 10118" --format tuple   # or: xml, outline

# Resolve components to a Who's On First place + coordinate (needs a gazetteer DB)
mailwoman parse "350 5th Ave, New York, NY 10118" --resolve --resolve-db ./wof.sqlite

# Geocode (admin/postcode coordinate)
mailwoman geocode "1600 Amphitheatre Pkwy, Mountain View, CA 94043"
```

## 라이브러리

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser()

const { tree } = await parser.parse("1600 Amphitheatre Parkway, Mountain View, CA 94043")
console.log(decodeAsJSON(tree))
// { region: "CA", locality: "Mountain View", street: "Amphitheatre",
//   house_number: "1600", street_suffix: "Parkway", postcode: "94043" }
```

라이브러리 및 CLI 사용법은 [`mailwoman` 패키지 README](./packages/mailwoman/README.ko.md)에서 확인할 수 있습니다. [첫 번째 주소 파싱하기](https://mailwoman.post/start)에서 실행된 파서 호출 예제를 살펴볼 수 있으며, [라이브러리 레퍼런스](https://mailwoman.post/reference/library)에서 공개 인터페이스를 확인할 수 있습니다.

## 드롭인 서버

이미 지오코딩 스택을 운영 중인 경우 기존 클라이언트가 사용하는 전송 형식을 그대로 지원하는 세 가지 HTTP 서버를 즉시 도입할 수 있습니다. PostgreSQL, Elasticsearch 또는 `osm2pgsql` 데이터 임포트 작업이 필요하지 않습니다.

| 패키지                                         | 지원 프로토콜                                      | 실행 명령                        |
| ---------------------------------------------- | -------------------------------------------------- | -------------------------------- |
| [`@mailwoman/nominatim`](./packages/nominatim) | Nominatim — `/search`, `/reverse`, `/status`       | `npx @mailwoman/nominatim serve` |
| [`@mailwoman/photon`](./packages/photon)       | Photon 자동완성 — `/api`, `/reverse` (GeoJSON)     | `npx @mailwoman/photon serve`    |
| [`@mailwoman/libpostal`](./packages/libpostal) | libpostal — `/parse`, `/expand` (지명 사전 불필요) | `npx @mailwoman/libpostal serve` |

geopy의 `Nominatim(domain="localhost:8080")`을 첫 번째 서버로 지정하면 정방향 및 역방향 지오코딩이 그대로 동작합니다. API는 IANA 시간대, UN/LOCODE, EU NUTS 코드, 좌표 형식, 일출·일몰 시각, 통화 정보를 담은 OpenCage 스타일의 `annotations` 블록을 반환하며, [`@mailwoman/annotations`](./packages/annotations)가 이 블록을 구성합니다. 평가용으로 호스팅되는 Photon 호환 엔드포인트도 바로 테스트할 수 있습니다.

```sh
curl "https://photon.mailwoman.post/api?q=berlin&limit=3"
```

세 서버의 OpenAPI 3.1 명세는 각 패키지에 포함되어 있으며 [mailwoman.post/openapi](https://mailwoman.post/openapi/photon.json)에서도 확인할 수 있습니다.

## 시스템 비교

아래 표는 각 시스템의 실행 요구 사항과 기능을 비교한 것이며 정확도를 비교하지 않습니다. Mailwoman은 Pelias Parser의 포크로 시작해 나머지 세 시스템과 프로토콜이 호환되는 드롭인 서버를 제공합니다.

|                           | Mailwoman                                      | libpostal         | Nominatim                  | Photon                          |
| ------------------------- | ---------------------------------------------- | ----------------- | -------------------------- | ------------------------------- |
| 리소스 규모               | ~22 MiB 모델 + SQLite 지명 사전                | 수 GB 데이터 블롭 | PostgreSQL + planet 임포트 | Elasticsearch/OpenSearch 인덱스 |
| 브라우저 실행             | 지원 (WASM)                                    | 미지원            | 미지원                     | 미지원                          |
| 파싱 → 라벨링된 구성 요소 | 지원 (노드 점수 제공, 선택적 등단조 보정 지원) | 지원              | —                          | —                               |
| 정방향 + 역방향 지오코딩  | 지원 (Who's On First 지명 사전)                | 미지원 (파싱만)   | 지원                       | 지원                            |
| 자동완성 / 입력 추천      | 지원 (Photon 호환 API)                         | 미지원            | 미지원                     | 지원                            |
| 주석(시간대, 통화 등)     | 지원 (OpenCage 스타일 블록)                    | 미지원            | 미지원                     | 미지원                          |

## 동작 원리

처리는 두 부분으로 나뉩니다.

- **모델이 주소 문법을 학습합니다.** 결정론적인 2,260만 파라미터 바이트-스템(byte-stem) 트랜스포머(~22 MiB int8)가 49개 라벨 우편 스키마에 대해 BIO 토큰 분류를 수행하여 생성형 환각 없이 도로명, 동·호수, 도시, 우편번호를 라벨링합니다.
- **지명 사전이 장소 지식을 제공합니다.** 출처가 추적되는 Who's On First SQLite 데이터베이스가 파싱된 구성 요소를 실제 장소와 좌표로 연결합니다.

지명 사전의 지식은 추론 시 _소프트 입력 특징_(앵커)으로 모델에 전달됩니다. 이 특징은 모델의 판단을 안내할 뿐 결과를 강제로 덮어쓰지 않습니다. LLM 분야의 RAG에 익숙하다면 이를 토큰 분류를 위한 RAG로 이해할 수 있습니다. 파싱된 각 구성 요소에는 신경망 디코더의 원시 라벨 점수가 기록되며, 선택적 등단조 보정 테이블(`createCalibrator`)을 적용해 일치하는 모델 버전의 원시 점수를 관측 라벨 빈도로 매핑할 수 있습니다. 기본 Node.js 파서는 보정 테이블을 적용하지 않습니다([신뢰도 점수가 알려 주는 정보](https://mailwoman.post/explanation/confidence-and-limits) 참고).

자세한 설명은 [Mailwoman이란](https://mailwoman.post/product) 문서에서 확인할 수 있습니다.

## 로케일 지원 범위

통합 글로벌 바이트-스템 모델은 단일 49개 라벨 헤드로 라틴 및 CJK 문자 체계를 모두 처리합니다. 지원 대상은 [`packages/codex/lib/support/targets.json`](./packages/codex/lib/support/targets.json)에 선언되어 있으며, 나열된 모든 국가와 문자 체계는 통과한 검증 테스트 케이스와 릴리스 검증으로 뒷받침됩니다.

| 지원 깊이          | 국가 (입력 문자 체계)                                                          | 검증 근거                                                                                    |
| ------------------ | ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| **주소 포인트**    | US (`en-Latn`), FR (`fr-Latn`), NO (`nb-Latn`)                                 | 전체 파이프라인 검증 케이스, 국가 주소 포인트 대장 및 홀드아웃 릴리스 요구 사항(`v25`/`v26`) |
| **도로**           | CA (`en-Latn`), IN (`en-Latn`), BR (`pt-Latn`), MX (`es-Latn`), ZA (`en-Latn`) | 도로 깊이 검증 케이스 및 홀드아웃 국가별 평가 요구 사항                                      |
| **도시·지역**      | GB, NZ, DE, ES, IT, AT, AU, BE, CH, NL, PL, PT, SE, UY (라틴), US (`ja-Jpan`)  | 도시·지역 깊이 검증 케이스, 국가별 좌표 패널 및 홀드아웃 릴리스 요구 사항                    |
| **우편번호 / CJK** | JP (`ja-Jpan`), KR 및 TW 통합 바이트-스템 파싱 및 좌표 보드                    | 우편번호 깊이 JP 검증 케이스 및 20,000행 규모의 JP, KR, TW 좌표 보드                         |

[브라우저 데모](https://mailwoman.post/demo)에서도 동일한 글로벌 모델을 제공합니다. 국가별 측정 결과와 커버리지 세부 사항은 [범위 선언](./docs/articles/reference/support.mdx) 및 [평가 보고서](./docs/records/evals/)에서 확인할 수 있습니다.

## 에이전트를 위한 관심 지점(POI) 및 공간 쿼리

모든 쿼리가 주소는 아닙니다. "런던의 중식당"은 영역 검색이며, "1인당 중식당 수가 가장 많은 유럽 국가는?"은 비교형 공간 집계입니다. Mailwoman은 개별 장소 검색을 `poi.db`(봉인된 Overture Places 공간 레이어)로 처리하고, 도시·지역·국가별 순위 질의는 `poi-rollups.db`(`mailwoman gazetteer build poi rollups`로 `poi.db` 옆에 생성)로 응답합니다. 소화전이나 우체통처럼 허용적 라이선스 출처가 없는 카테고리는 정답처럼 보이는 빈 결과를 반환하는 대신 의도적으로 응답을 보류합니다.

[`@mailwoman/mcp`](./packages/mcp)는 Codex CLI, Claude Code 및 기타 MCP 클라이언트를 위해 stdio를 통해 7개의 기본 읽기 전용 도구를 제공합니다: `mailwoman_parse`, `mailwoman_geocode`, `mailwoman_places_in_bbox`, `mailwoman_poi_search`, `mailwoman_poi_aggregate`, `mailwoman_overpass_export`, `mailwoman_layer_manifest`. `mailwoman_poi_aggregate`는 `source_present` 기준의 관측 하한 개수, 표준 Who's On First 인구 분모, 동종 카테고리 비율(`chinese_restaurant / restaurant`), 명시적인 대륙 횡단 소속 메타데이터, 그리고 커버리지 편차나 분류 세분도가 순위를 왜곡할 수 있을 때 구조화된 귀추 가설(`fact`, `deduction`, `estimate`, `hypothesis`)을 보고합니다.

```sh
# Search individual venues in or near a place
mailwoman poi "gas station near Springfield, IL" --db poi.db

# List administrative places intersecting a WGS-84 bounding box
mailwoman places --bbox=-0.2,51.45,0.05,51.55 --depth locality --format text

# Build the sealed poi-rollups.db sidecar for multi-city and multi-country rankings
mailwoman gazetteer build poi rollups
```

자세한 내용은 [MCP 설정 가이드](https://mailwoman.post/guides/use-mcp), [POI 순위 및 집계 가이드](https://mailwoman.post/guides/aggregate-pois), [경계 상자 내 장소 검색 가이드](https://mailwoman.post/guides/find-places-in-bbox)에서 확인할 수 있습니다.

## 레코드 매칭, 데이터 보강 및 생태계 패키지

`mailwoman`은 `@mailwoman/*` 주소 인텔리전스 툴킷의 기본 진입점입니다. 추가 패키지는 레코드 매칭, 서식 지정, 지리 데이터 보강 및 에이전트 도구를 제공합니다.

| 패키지                                                         | 기능 설명                                                                              |
| -------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| [`@mailwoman/match`](./packages/match)                         | 지오코딩 우선 레코드 매처: 블로킹 → 점수 산정 → 클러스터링 (Fellegi-Sunter)            |
| [`@mailwoman/entity-resolution`](./packages/entity-resolution) | 비정형 주소 레코드를 지오코딩된 개체로 통합하고 GeoJSON으로 내보내기                   |
| [`@mailwoman/address-id`](./packages/address-id)               | 조인 및 중복 제거를 위한 안정적 주소 기본 키 (`<state>.<H3-cell>.<hash>`)              |
| [`@mailwoman/annotations`](./packages/annotations)             | 드롭인 서버를 구동하는 OpenCage 스타일 주석 조합기                                     |
| [`@mailwoman/timezone-lookup`](./packages/timezone-lookup)     | 좌표 → IANA 시간대 (`node:sqlite` 기반 다각형 내부 점 판별)                            |
| [`@mailwoman/un-locode-lookup`](./packages/un-locode-lookup)   | 장소 → UN/LOCODE 무역 위치 코드                                                        |
| [`@mailwoman/nuts-lookup`](./packages/nuts-lookup)             | EU 좌표 → NUTS 통계 구역                                                               |
| [`@mailwoman/codex`](./packages/codex)                         | 우편 주소 포매터 (구성 요소 → 국가별 형식 문자열) 및 기반 참조 데이터                  |
| [`@mailwoman/mcp`](./packages/mcp)                             | stdio를 통해 파싱/지오코딩/POI 검색/OverpassQL 내보내기를 제공하는 에이전트용 MCP 서버 |
| [`@mailwoman/poi-taxonomy`](./packages/poi-taxonomy)           | POI 쿼리 감지를 뒷받침하는 카테고리 어휘집: Overture 분류 스냅샷 및 동의어 표          |

## 라이선스

Mailwoman은 듀얼 라이선스로 제공됩니다.

- **[AGPL-3.0-only](https://www.gnu.org/licenses/AGPL-3.0.html)** (오픈 소스 용도): 소프트웨어를 사용, 수정, 재배포할 수 있으나 수정 사항을 공유해야 하며 네트워크 서비스로 제공할 경우 소스 코드를 공개해야 합니다.
- **상용 라이선스** (비공개 소스·상용 용도): AGPL의 소스 공개 의무 없이 사용할 수 있습니다. `hello@sister.software`로 문의하십시오.

릴리스 노트는 [GitHub 릴리스 페이지](https://github.com/sister-software/mailwoman/releases)에 게시됩니다. 공식 EU 소스 미러는 [openCode](https://gitlab.opencode.de/sister-software/mailwoman)에서 운영되며, 사전 학습된 모델 가중치는 [Hugging Face](https://huggingface.co/sister-software)에 게시됩니다. Mailwoman은 [Interoperable Europe OSS 카탈로그](https://interoperable-europe.ec.europa.eu/eu-oss-catalogue/solutions/mailwoman)에도 등재되어 있으며 [OpenStreetMap Wiki](https://wiki.openstreetmap.org/wiki/Mailwoman)에 문서화되어 있습니다.

수집하는 정보와 수집하지 않는 정보는 [개인정보 처리방침](https://mailwoman.post/privacy)에 명시되어 있습니다. 후원자와 스폰서는 기계 판독 가능한 [funding.json](https://mailwoman.post/funding.json)을 확인할 수 있습니다. 거버넌스 및 삭제 요청 절차는 [커뮤니티 가이드라인](https://mailwoman.post/community-guidelines), [데이터 추출 가이드라인](https://mailwoman.post/data-extraction-guidelines), [저작권 침해 신고](https://mailwoman.post/copyright-takedown), [데이터 삭제 요청](https://mailwoman.post/data-takedown)을 참고하십시오. 보안 취약점은 [`SECURITY.md`](./SECURITY.md)에 따라 비공개로 제보해 주시기 바랍니다.

Mailwoman 중 [Pelias Parser](https://github.com/pelias/parser)에서 파생된 부분은 MIT 라이선스를 유지하며, 포함된 서드파티 데이터는 각자의 약관을 따릅니다. 전체 출처 목록은 [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md)에서 확인할 수 있습니다.

---

## Mailwoman 개발

> [!NOTE]
> **이 섹션은 이 저장소에서 Mailwoman _자체를 개발하려는_ 분들을 위한 안내입니다.** Mailwoman을 _사용_하기만 한다면 위의 게시된 패키지만으로 충분하며, 저장소를 복제하거나 빌드하거나 이 아래를 읽을 필요가 없습니다.

Mailwoman은 Yarn 4 모노레포로, 하나의 기본 패키지(`mailwoman`)와 이를 구성하는 범위 지정 `@mailwoman/*` 워크스페이스로 이루어져 있습니다. 전체 안내 지도(워크스페이스, 다음으로 읽을 문서, 릴리스 파이프라인)는 [`CONTRIBUTING.md`](./CONTRIBUTING.md)에서, 설계 기록은 [`docs/articles/`](./docs/articles/)에서 확인할 수 있습니다.

```sh
git clone https://github.com/sister-software/mailwoman.git
cd mailwoman
yarn install
yarn compile        # tsc -b across all workspaces
yarn test           # vitest (runs from source, no precompile)
```

### 레거시 규칙 엔진

Mailwoman은 본래 규칙 기반 엔진인 [Pelias Parser](https://github.com/pelias/parser)의 TypeScript 포크로 시작했습니다. 토크나이저, 사전·패턴 분류기 집합, 그리고 일관된 해를 열거하는 `ExclusiveCartesianSolver`로 구성되어 있었습니다. 신경망 시퀀스 라벨러가 주 파싱 경로로 자리 잡으면서 규칙 엔진은 퇴역했고, v7.0.0에서 코드 트리에서 삭제되었습니다(`@mailwoman/classifiers` 및 `@mailwoman/core/{solver,classification}` 구현). 마지막 독립 릴리스는 동결된 `@mailwoman/classifiers@6.x`입니다. 게시된 패키지 사용자는 신경망 파이프라인만 사용합니다.

### 기여하기

저장소를 포크한 뒤 피처 브랜치에서 `main`을 대상으로 풀 리퀘스트를 열어 주시기 바랍니다. 단위 테스트를 함께 포함해 주십시오. 모델 작업 런북(변경 사항이 통과해야 하는 평가 항목 및 학습 데이터 하위 집합 추가 방법)은 [`docs/engineering/CONTRIBUTING_MODEL_WORK.mdx`](./docs/engineering/CONTRIBUTING_MODEL_WORK.mdx)에 있습니다.

## 감사의 글

이 프로젝트는 Pelias 커뮤니티, OpenStreetMap, Who's On First, OpenAddresses, 그리고 폭넓은 오픈 지리정보 생태계의 노력 위에 서 있습니다. 자세한 내용은 [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md)를 참고하십시오.
