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

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/static/img/mailwoman-seal-magenta.svg">
    <img src="docs/static/img/mailwoman-seal-navy.svg" alt="" width="96" height="96">
  </picture>
</p>

<h1 align="center">Mailwoman</h1>

<p align="center"><strong>확률 보정과 검색 증강을 적용한 우편 주소 파서.</strong></p>

<p align="center">
  <a href="https://www.npmjs.com/package/mailwoman"><img alt="npm version" src="https://img.shields.io/npm/v/mailwoman?color=ff00b0&label=npm"></a>
  <a href="https://github.com/sister-software/mailwoman/actions/workflows/test.yml"><img alt="Tests" src="https://img.shields.io/github/actions/workflow/status/sister-software/mailwoman/test.yml?branch=main&label=tests"></a>
  <a href="https://www.bestpractices.dev/projects/13577"><img alt="OpenSSF Best Practices" src="https://www.bestpractices.dev/projects/13577/badge"></a>
  <img alt="license" src="https://img.shields.io/npm/l/mailwoman?color=663399">
  <img alt="node version" src="https://img.shields.io/node/v/mailwoman?color=339933">
</p>

<p align="center">
  <a href="https://mailwoman.post/demo"><strong>라이브 데모</strong></a> ·
  <a href="https://mailwoman.post">문서 및 블로그</a> ·
  <a href="https://mailwoman.post/start">시작하기</a>
</p>

<p align="center">
  <img src="docs/static/img/readme-terminal.svg" alt="터미널 세션: npx mailwoman parse가 자유 텍스트 주소를 구조화된 JSON 구성 요소로 변환하는 모습" width="760">
</p>

Mailwoman은 자유 형식의 우편 주소를 구조화된 구성 요소(건물 번호, 도로명, 시/군/구, 주/도, 우편번호, 국가)로 분해하고, 오픈 지명 사전(가제티어)을 통해 좌표로 해석합니다. 약 3천만 파라미터 규모의 소형 Transformer 인코더가 33개 라벨 스키마에 대해 BIO 토큰 분류를 수행합니다. 이는 LLM이 **아니며** 생성형 구성 요소도 전혀 없습니다. 전통적인 개체명 인식 방식으로 동작하며, 짧고 구조화된 문자열에 잘 맞습니다.

Elasticsearch나 수 기가바이트 규모의 libpostal 설치 없이 Node.js와 브라우저에서 모두 실행됩니다. 모델 크기는 약 30 MB이며, SQLite 지명 사전에서 가용한 가장 정밀한 단계(행정구역, 우편번호, 도로, 또는 건물 지붕 좌표[미국 및 프랑스 국가 주소 등록부])로 좌표를 해석합니다.

```sh
npx mailwoman parse "1600 Amphitheatre Parkway, Mountain View, CA 94043"
```

## 설치

```sh npm2yarn
npm install mailwoman
```

이 명령은 CLI, 신경망 런타임 및 미국 영어 모델 가중치를 함께 설치합니다. 프랑스 주소에는 `@mailwoman/neural-weights-fr-fr`을, 좌표 해석에는 `@mailwoman/resolver-wof-sqlite`를 추가하세요.

> [!IMPORTANT]
> Node.js ≥ 24.18.0이 필요합니다.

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

라이브러리와 CLI 사용법은 [`mailwoman` 패키지 README](./packages/mailwoman/README.md)에서 확인할 수 있습니다. [첫 번째 파싱 예제](https://mailwoman.post/start)에서 실행된 파서 호출 결과를 살펴볼 수 있으며, [라이브러리 레퍼런스](https://mailwoman.post/reference/library)에서 공개 인터페이스를 확인할 수 있습니다.

## 드롭인 서버

이미 지오코딩 스택을 운영 중이라면 기존 클라이언트가 사용하는 전송 형식을 그대로 지원하는 세 가지 HTTP 서버를 바로 도입할 수 있습니다. PostgreSQL, Elasticsearch 또는 `osm2pgsql` 데이터 가져오기 작업이 필요하지 않습니다.

| 패키지                                         | 지원 프로토콜                                      | 실행 명령                        |
| ---------------------------------------------- | -------------------------------------------------- | -------------------------------- |
| [`@mailwoman/nominatim`](./packages/nominatim) | Nominatim — `/search`, `/reverse`, `/status`       | `npx @mailwoman/nominatim serve` |
| [`@mailwoman/photon`](./packages/photon)       | Photon 자동 완성 — `/api`, `/reverse` (GeoJSON)    | `npx @mailwoman/photon serve`    |
| [`@mailwoman/libpostal`](./packages/libpostal) | libpostal — `/parse`, `/expand` (지명 사전 불필요) | `npx @mailwoman/libpostal serve` |

geopy의 `Nominatim(domain="localhost:8080")`을 첫 번째 서버로 지정하면 정방향 및 역방향 지오코딩이 그대로 작동합니다. API는 IANA 시간대, UN/LOCODE, EU NUTS 코드, 좌표 형식, 일출/일몰 시각, 통화 정보를 담은 OpenCage 스타일의 `annotations` 블록을 반환하며, [`@mailwoman/annotations`](./annotations)가 이 블록을 구성합니다. 평가용으로 호스팅되는 Photon 호환 엔드포인트도 바로 테스트해 볼 수 있습니다.

```sh
curl "https://photon.mailwoman.post/api?q=berlin&limit=3"
```

세 서버의 OpenAPI 3.1 명세는 각 패키지에 포함되어 있으며 [mailwoman.post/openapi](https://mailwoman.post/openapi/photon.yaml)에서도 확인할 수 있습니다.

## 시스템 비교

아래 표는 각 시스템의 실행 요구 사항과 기능을 비교한 것이며 정확도를 비교하지 않습니다. Mailwoman은 Pelias Parser의 포크로 시작해 나머지 세 시스템과 프로토콜이 호환되는 드롭인 서버를 제공합니다.

|                           | Mailwoman                       | libpostal         | Nominatim                  | Photon                          |
| ------------------------- | ------------------------------- | ----------------- | -------------------------- | ------------------------------- |
| 리소스 규모               | ~30 MB 모델 + SQLite 지명 사전  | 수 GB 데이터 블롭 | PostgreSQL + planet 임포트 | Elasticsearch/OpenSearch 인덱스 |
| 브라우저 실행             | 지원 (WebGPU / WASM)            | 미지원            | 미지원                     | 미지원                          |
| 파싱 → 라벨링된 구성 요소 | 지원 (보정된 신뢰도 포함)       | 지원              | —                          | —                               |
| 정방향 + 역방향 지오코딩  | 지원 (Who's On First 지명 사전) | 미지원 (파싱만)   | 지원                       | 지원                            |
| 자동 완성 / 입력 추천     | 지원 (Photon 호환 API)          | 미지원            | 미지원                     | 지원                            |
| 주석(시간대, 통화 등)     | 지원 (OpenCage 스타일 블록)     | 미지원            | 미지원                     | 미지원                          |

## 동작 원리

작업은 두 부분으로 나뉩니다.

- **모델이 주소 문법을 학습합니다.** 실제 주소와 합성 주소로 구성된 다양한 코퍼스에서 처음부터 학습된 시퀀스 라벨러가 어느 구간이 도로명, 지역명, 우편번호인지 판별합니다.
- **지명 사전이 장소 지식을 제공합니다.** 출처가 추적되는 Who's On First 데이터베이스가 파싱된 구성 요소를 실제 장소와 좌표로 연결합니다.

지명 사전의 지식은 추론 시 _소프트 입력 특징_(앵커)으로 모델에 전달됩니다. 이 특징은 모델의 판단에 참고 자료를 제공할 뿐 결과를 강제로 덮어쓰지 않습니다. LLM 분야의 RAG에 익숙하다면 이를 토큰 분류를 위한 RAG로 볼 수 있습니다. 파서가 반환하는 신뢰도는 확률 보정을 거친 값이며, `0.88`을 반환했다면 실제로 약 88%의 확률로 맞습니다.

자세한 설명은 [Mailwoman이란](https://mailwoman.post/product) 문서를 참고하세요.

## 지원 로케일

이 표에는 좌표 기반 평가로 검증된 로케일만 기재합니다.

| 티어                                  | 로케일                                                 | 검증 근거                                                                                           |
| ------------------------------------- | ------------------------------------------------------ | --------------------------------------------------------------------------------------------------- |
| **1 — 최우선 지원, 하한선 강제 적용** | US, FR                                                 | 태그별 평가 하한선이 모든 릴리스를 검증합니다. FR 좌표 패널(n=3000): 100% 해석, resolved-p90 6.6 km |
| **2 — 학습 완료 + 좌표 패널 검증**    | IT, PT, PL, AT, CZ, DE, AU, BE, ES, NL, CH, HR, DK, FI | 로케일별 좌표 패널(각 n=1000), 전체 resolved-p90 ≤ 10 km, NL resolved-p50 0.05 km                   |
| **3 — 학습 완료, 제한적 측정**        | NO, SE                                                 | 좌표 패널이 구축되어 있으며 잔여 오류 유형을 검토 중입니다.                                         |

[브라우저 데모](https://mailwoman.post/demo)도 동일한 로케일을 지원합니다. 국가별 세부 측정치는 [범위 선언](./docs/engineering/SCOPE.mdx)과 [평가 보고서](./docs/records/evals/)에서 확인할 수 있습니다.

## 에이전트를 위한 관심 지점(POI) 및 공간 쿼리

모든 쿼리가 주소는 아닙니다. "런던의 중식당"은 영역 검색이며, "1인당 중식당 수가 가장 많은 유럽 국가는 어디인가?"는 비교형 공간 집계입니다. Mailwoman은 개별 장소 검색을 `poi.db`(패키징된 Overture Places 공간 레이어)로 처리하고, 도시·지역·국가별 순위 질의는 `poi-rollups.db`(`mailwoman gazetteer build poi rollups`로 `poi.db` 옆에 생성)로 응답합니다. 소화전이나 우체통처럼 허용적 라이선스 출처가 없는 카테고리는 정답처럼 보이는 빈 결과를 돌려주는 대신 의도적으로 기권합니다.

[`@mailwoman/mcp`](./packages/mcp)는 Codex CLI, Claude Code 및 기타 MCP 클라이언트를 위해 stdio를 통해 7개의 기본 읽기 전용 도구를 제공합니다: `mailwoman_parse`, `mailwoman_geocode`, `mailwoman_places_in_bbox`, `mailwoman_poi_search`, `mailwoman_poi_aggregate`, `mailwoman_overpass_export`, `mailwoman_layer_manifest`. `mailwoman_poi_aggregate`는 `source_present` 기준의 관측 하한 개수, 표준 Who's On First 인구 분모, 동종 카테고리 비율(`chinese_restaurant / restaurant`), 명시적인 대륙 횡단 소속 메타데이터, 그리고 커버리지 편차나 분류 세분도가 순위를 왜곡할 수 있을 때 구조화된 귀추 가설(`fact`, `deduction`, `estimate`, `hypothesis`)을 보고합니다.

```sh
# Search individual venues in or near a place
mailwoman poi "gas station near Springfield, IL" --db poi.db

# List administrative places intersecting a WGS-84 bounding box
mailwoman places --bbox=-0.2,51.45,0.05,51.55 --depth locality --format text

# Build the sealed poi-rollups.db sidecar for multi-city and multi-country rankings
mailwoman gazetteer build poi rollups
```

자세한 내용은 [MCP 설정 가이드](https://mailwoman.post/guides/use-mcp), [POI 순위 및 집계 가이드](https://mailwoman.post/guides/aggregate-pois), [경계 상자 내 장소 검색 가이드](https://mailwoman.post/guides/find-places-in-bbox)를 참고하세요.

## 파싱과 지오코딩 그 이상

`mailwoman`은 `@mailwoman/*` 툴킷의 기본 진입점입니다. 추가 패키지는 다음 기능을 제공합니다.

| 패키지                                                | 기능 설명                                                                              |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------- |
| [`@mailwoman/match`](./match)                         | 지오코딩 우선 레코드 매처: 블로킹 → 점수 산정 → 클러스터링 (Fellegi-Sunter)            |
| [`@mailwoman/entity-resolution`](./entity-resolution) | 비정형 주소 레코드를 지오코딩된 개체로 통합하고 GeoJSON으로 내보내기                   |
| [`@mailwoman/address-id`](./address-id)               | 조인 및 중복 제거를 위한 안정적 주소 기본 키 (`<state>.<H3-cell>.<hash>`)              |
| [`@mailwoman/annotations`](./annotations)             | 드롭인 서버를 구동하는 OpenCage 스타일 주석 조합기                                     |
| [`@mailwoman/timezone-lookup`](./timezone-lookup)     | 좌표 → IANA 시간대 (`node:sqlite` 기반 다각형 내부 점 판별)                            |
| [`@mailwoman/un-locode-lookup`](./un-locode-lookup)   | 장소 → UN/LOCODE 무역 위치 코드                                                        |
| [`@mailwoman/nuts-lookup`](./nuts-lookup)             | EU 좌표 → NUTS 통계 구역                                                               |
| [`@mailwoman/codex`](./codex)                         | 우편 주소 포매터 (구성 요소 → 국가별 형식 문자열) 및 기반 참조 데이터                  |
| [`@mailwoman/mcp`](./packages/mcp)                    | stdio를 통해 파싱/지오코딩/POI 검색/OverpassQL 내보내기를 제공하는 에이전트용 MCP 서버 |
| [`@mailwoman/poi-taxonomy`](./poi-taxonomy)           | POI 쿼리 감지를 뒷받침하는 카테고리 어휘집: Overture 분류 스냅샷 및 동의어 표          |

## 라이선스

Mailwoman은 듀얼 라이선스로 제공됩니다.

- **[AGPL-3.0-only](https://www.gnu.org/licenses/AGPL-3.0.html)** (오픈소스 용도). 소프트웨어를 사용, 수정, 재배포할 수 있으나 수정 사항을 공유해야 하며 네트워크 서비스로 제공할 경우 소스 코드를 공개해야 합니다.
- **상용 라이선스** (비공개 소스/상용 용도). AGPL의 소스 공개 의무 없이 사용할 수 있습니다. `hello@sister.software`로 문의하세요.

릴리스 노트는 [GitHub 릴리스 페이지](https://github.com/sister-software/mailwoman/releases)에 게시됩니다. 공식 EU 소스 미러는 [openCode](https://gitlab.opencode.de/sister-software/mailwoman)에서 운영되며, 사전 학습된 모델 가중치는 [Hugging Face](https://huggingface.co/sister-software)에 게시됩니다. Mailwoman은 [Interoperable Europe OSS 카탈로그](https://interoperable-europe.ec.europa.eu/eu-oss-catalogue/solutions/mailwoman)에도 등재되어 있으며 [OpenStreetMap Wiki](https://wiki.openstreetmap.org/wiki/Mailwoman)에 문서화되어 있습니다.

수집하는 정보와 수집하지 않는 정보는 [개인정보 처리방침](https://mailwoman.post/privacy)에 명시되어 있습니다. 후원자와 스폰서는 기계 판독 가능한 [funding.json](https://mailwoman.post/funding.json)을 확인할 수 있습니다. 거버넌스 및 삭제 요청 절차는 [커뮤니티 가이드라인](https://mailwoman.post/community-guidelines), [데이터 추출 가이드라인](https://mailwoman.post/data-extraction-guidelines), [저작권 삭제 요청](https://mailwoman.post/copyright-takedown), [데이터 삭제 요청](https://mailwoman.post/data-takedown)을 참고하세요. 보안 취약점은 [`SECURITY.md`](./SECURITY.md)에 따라 비공개로 제보해 주세요.

Mailwoman 중 [Pelias Parser](https://github.com/pelias/parser)에서 파생된 부분은 MIT 라이선스를 유지하며, 포함된 서드파티 데이터는 각자의 약관을 따릅니다. 전체 출처 목록은 [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md)에서 확인할 수 있습니다.

---

## Mailwoman 개발

> [!NOTE]
> **이 섹션은 이 저장소에서 Mailwoman _자체를 개발하려는_ 분들을 위한 안내입니다.** Mailwoman을 _사용_하기만 한다면 위의 게시된 패키지만으로 충분하며, 저장소를 복제하거나 빌드하거나 이 아래를 읽을 필요가 없습니다.

Mailwoman은 Yarn 4 모노레포로, 하나의 기본 패키지(`mailwoman`)와 이를 구성하는 범위 지정 `@mailwoman/*` 워크스페이스로 이루어져 있습니다. 전체 안내 지도(워크스페이스, 다음으로 읽을 문서, 릴리스 파이프라인)는 [`AGENTS.md`](./AGENTS.md)에서, 설계 기록은 [`docs/records/plan/`](./docs/records/plan/)에서 시작하세요.

```sh
git clone https://github.com/sister-software/mailwoman.git
cd mailwoman
yarn install
yarn compile        # tsc -b across all workspaces
yarn test           # vitest (runs from source, no precompile)
```

### 레거시 규칙 엔진

Mailwoman은 본래 규칙 기반 엔진인 [Pelias Parser](https://github.com/pelias/parser)의 TypeScript 포크로 시작했습니다. 토크나이저, 사전/패턴 분류기 집합, 그리고 일관된 해를 열거하는 `ExclusiveCartesianSolver`로 구성되어 있었습니다. 신경망 시퀀스 라벨러가 주 파싱 경로로 자리 잡으면서 규칙 엔진은 퇴역했고, v7.0.0에서 코드 트리에서 삭제되었습니다(`@mailwoman/classifiers` 및 `@mailwoman/core/{solver,classification}` 구현). 마지막 독립 릴리스는 동결된 `@mailwoman/classifiers@6.x`입니다. 게시된 패키지 사용자는 신경망 파이프라인만 사용합니다.

### 기여하기

저장소를 포크한 뒤 피처 브랜치에서 `main`을 대상으로 풀 리퀘스트를 열어 주세요. 단위 테스트를 함께 포함해 주시기 바랍니다. 모델 작업 런북(변경 사항이 통과해야 하는 평가 항목 및 학습 데이터 하위 집합 추가 방법)은 [`docs/engineering/CONTRIBUTING_MODEL_WORK.mdx`](./docs/engineering/CONTRIBUTING_MODEL_WORK.mdx)에 있습니다.

## 감사의 글

이 프로젝트는 Pelias 커뮤니티, OpenStreetMap, Who's On First, OpenAddresses, 그리고 폭넓은 오픈 지리정보 생태계의 노력 위에 서 있습니다. 자세한 내용은 [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md)를 참고하세요.
