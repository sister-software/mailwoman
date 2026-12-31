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

# mailwoman

<p>
  <a href="https://www.npmjs.com/package/mailwoman"><img alt="npm version" src="https://img.shields.io/npm/v/mailwoman?color=ff00b0&label=npm"></a>
  <a href="https://github.com/sister-software/mailwoman/actions/workflows/test.yml"><img alt="Tests" src="https://img.shields.io/github/actions/workflow/status/sister-software/mailwoman/test.yml?branch=main&label=tests"></a>
  <a href="https://www.bestpractices.dev/projects/13577"><img alt="OpenSSF Best Practices" src="https://www.bestpractices.dev/projects/13577/badge"></a>
  <img alt="license" src="https://img.shields.io/npm/l/mailwoman?color=663399">
  <img alt="node version" src="https://img.shields.io/node/v/mailwoman?color=339933">
</p>

Node.js, 컨테이너 및 브라우저 환경에서 국제 주소를 완전 오프라인으로 파싱, 지오코딩 및 매칭합니다.

`mailwoman`은 한 번의 `npm install`만으로 CLI, TypeScript 라이브러리, 그리고 라틴 및 한중일(CJK) 문자 체계의 215개 이상 지역을 지원하는 ~22 MiB 글로벌 신경망 모델을 함께 제공합니다. 로컬 SQLite 데이터 레이어와 결합하면 1 GB 미만의 RAM으로 전 세계 지오코딩을 실행할 수 있으며, 구성 요소 기반 레코드 매칭을 위한 `@mailwoman/match` 및 `@mailwoman/entity-resolution`, 또는 Nominatim, Photon, libpostal 및 OGC API 드롭인 서버와 함께 사용할 수 있습니다.

## 빠른 시작

```sh
npx mailwoman parse "1600 Amphitheatre Parkway, Mountain View, CA 94043"
```

```sh
npm install mailwoman
```

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser()

const { tree } = await parser.parse("1600 Amphitheatre Parkway, Mountain View, CA 94043")
console.log(decodeAsJSON(tree))
// {
//   house_number: "1600",
//   street: "Amphitheatre",
//   street_suffix: "Parkway",
//   locality: "Mountain View",
//   region: "CA",
//   postcode: "94043"
// }
```

Node.js 24 이상(`^24.24 || >=26.15.1`)이 필요합니다.

## 동작 방식

Mailwoman은 주소 이해 과정을 명확하게 두 영역으로 분리합니다.

- **경량 신경망 인코더가 문법을 학습합니다.** 2,260만 파라미터 규모의 바이트-스템(byte-stem) 트랜스포머가 49개 라벨 우편 스키마에 대해 BIO 토큰 분류를 수행합니다. 비생성형이며 결정론적이고 CPU에서 빠르게 동작합니다.
- **로컬 지명 사전이 지리 정보를 제공합니다.** 출처가 추적되는 Who's On First SQLite 데이터베이스가 파싱된 구성 요소를 실제 장소와 좌표로 해석합니다.

지리 지식은 추론 시점에 소프트 입력 앵커로 제공되어 모델을 덮어쓰지 않으면서 분류를 안내합니다. 파싱된 각 노드는 디코더 신뢰도 점수를 기록하며, 선택적 등단조 보정 테이블을 통해 일치하는 모델 버전의 원시 점수를 관측 빈도로 매핑할 수 있습니다.

## CLI

```sh
# Parse an address
mailwoman parse "123 Main St, Springfield, IL 62701"

# Parse with an explicit locale
mailwoman parse "10 Rue de la Paix, 75002 Paris" --locale fr-FR

# Pull the worldwide places gazetteer and geocode locally
mailwoman data pull places
mailwoman geocode "1600 Amphitheatre Pkwy, Mountain View, CA 94043"

# List administrative places in a bounding box
mailwoman places --bbox=-0.2,51.45,0.05,51.55 --depth locality --format text

# Search points of interest near an anchor place
mailwoman poi "Chinese restaurants in London"

# Deduplicate records across datasets
mailwoman registry run --sources config.json --out entities.geojson

# Inspect your local install and see one-command fixes
mailwoman doctor
```

## 라이브러리 API

`createParser`는 번들된 글로벌 모델을 한 번만 불러와 호출 간에 준비 상태를 유지합니다. `await using`으로 자동 해제하거나, 장기 실행 서버에서 단일 인스턴스를 유지하고 종료 시 `await parser[Symbol.asyncDispose]()`를 호출하십시오.

```ts
import { createParser, decodeAsJSON, decodeAsTuples } from "mailwoman"

await using parser = await createParser({
	locale: "en-US",
	caseNormalization: "title-case",
})

const result = await parser.parse("350 5th Ave, New York, NY 10118", {
	locale: "en-US",
	placerCountryUse: "filter",
})

const json = decodeAsJSON(result.tree)
const tuples = decodeAsTuples(result.tree)

for (const root of result.tree.roots) {
	console.log(`${root.tag}: "${root.value}" (${root.confidence.toFixed(2)})`)
}
```

각 호출은 다음 항목을 포함한 `PipelineResult`를 반환합니다.

- `tree` — 모든 노드에 신뢰도 점수가 포함된 계층적 `AddressTree`
- `kind` — 감지된 쿼리 유형(`structured_address`, `postcode_only`, `locality_only`, …)과 신뢰도
- `locale` — 감지되거나 명시된 로케일
- `queryShape` — 구조적 입력 사전 정보
- `timing` — 단계별 실제 소요 시간 내역

## 주소 지오코딩 및 공간 레이어

`mailwoman data pull places`로 전 세계 지명 사전을 내려받거나, 프로그래밍 방식의 좌표 산출을 위해 `@mailwoman/resolver-wof-sqlite`를 설치하십시오.

```sh
# Coordinate resolution (`mailwoman geocode` and `--resolve`)
npm install @mailwoman/resolver-wof-sqlite
```

프로그래밍 방식으로는 `@mailwoman/resolver-wof-sqlite`의 `WOFCandidateTableLookup`과 `@mailwoman/resolver`의 `createWOFResolver`를 조합한 뒤, 이 리졸버를 `mailwoman/engine/runtime-pipeline`의 `createRuntimePipeline`에 전달합니다. 그러면 해석된 `result.tree` 루트에 `placeID`와 좌표가 채워집니다.

주소 포인트나 도로 보간 레이어가 일치하지 않으면 각 국가의 지리적 특성에 맞게 조정된 행정 좌표 단계를 따라 해석합니다.

```text
GB unit / NL PC6 / CA urban LDU   →   postcode, locality, dependent_locality, region, country
Germany                            →   postcode, locality, dependent_locality, region, country
all other countries                →   locality, dependent_locality, postcode, region, country
```

브라우저 및 Worker 배포 환경에서는 WASM SIMD 추론(`model.mwn1`)과 오프 메인 스레드 Parser Web Worker를 제공하는 [`@mailwoman/browser-runtime`](https://www.npmjs.com/package/@mailwoman/browser-runtime)을 참고하십시오.

## 관심 지점(POI) 집계

`mailwoman/poi/aggregate`를 사용해 `poi-rollups.db`와 `admin-global-priority.db`에서 도시, 지역 또는 국가 순위를 산출할 수 있습니다.

```ts
import { wofExtractPathsByName } from "@mailwoman/resolver-wof-sqlite/paths"
import { poiRollupsDatabasePath, type POIRollupDatabase } from "@mailwoman/resolver-wof-sqlite/poi"
import type { PopulationDatabase } from "@mailwoman/resolver-wof-sqlite/population"
import { openBuiltClient } from "@mailwoman/sqlite/sealed"
import { aggregatePOIs, POIAggregateGroupBy, POIAggregateMetric } from "mailwoman/poi/aggregate"

using rollupsDB = await openBuiltClient<POIRollupDatabase>(poiRollupsDatabasePath())
using adminDB = await openBuiltClient<PopulationDatabase>(wofExtractPathsByName().adminGlobalPriority)

const result = await aggregatePOIs(
	{
		category: "Chinese restaurants",
		groupBy: POIAggregateGroupBy.Country,
		grouping: "europe",
		metric: POIAggregateMetric.PerCapita,
		limit: 10,
	},
	{ rollupsDB, adminDB }
)
```

## 생태계 패키지

각 파이프라인 단계와 런타임 인터페이스는 개별 패키지로 배포됩니다. `mailwoman`은 핵심 스택을 바로 사용할 수 있도록 기본으로 연결해 제공합니다.

| 패키지                                                                                             | 역할                                                                                                   |
| -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| [`mailwoman`](https://www.npmjs.com/package/mailwoman)                                             | 통합 CLI 및 `createParser` 라이브러리                                                                  |
| [`create-mailwoman`](https://www.npmjs.com/package/create-mailwoman)                               | 브라우저, Docker, 프록시, 중복 제거, BYOD 워크플로용 프로젝트 스캐폴더                                 |
| [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core)                                 | 핵심 타입, 파이프라인 코디네이터, 디코더 및 사전                                                       |
| [`@mailwoman/neural`](https://www.npmjs.com/package/@mailwoman/neural)                             | 신경망 추론 런타임 (Node 기본 Rust N-API `NativeNeuralRunner` + ONNX Runtime 폴백, 브라우저 WASM SIMD) |
| [`@mailwoman/neural-weights-en-us`](https://www.npmjs.com/package/@mailwoman/neural-weights-en-us) | 번들된 en-US 글로벌 바이트-스템 모델 가중치                                                            |
| [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex)                               | 우편 참조 테이블, 국가별 규칙 및 주소 서식 지정                                                        |
| [`@mailwoman/browser-runtime`](https://www.npmjs.com/package/@mailwoman/browser-runtime)           | 브라우저 릴리스 로더, Web Worker 파서 클라이언트 및 오프라인 팩                                        |
| [`@mailwoman/api`](https://www.npmjs.com/package/@mailwoman/api)                                   | 통합 HTTP + OGC API(Common, Features, Search, DGGS) + OpenAPI 3.1                                      |
| [`@mailwoman/mcp`](https://www.npmjs.com/package/@mailwoman/mcp)                                   | AI 에이전트용 로컬 MCP 서버                                                                            |
| [`@mailwoman/nominatim`](https://www.npmjs.com/package/@mailwoman/nominatim)                       | Nominatim 호환 드롭인 HTTP API                                                                         |
| [`@mailwoman/photon`](https://www.npmjs.com/package/@mailwoman/photon)                             | Photon 호환 드롭인 자동완성 HTTP API                                                                   |
| [`@mailwoman/libpostal`](https://www.npmjs.com/package/@mailwoman/libpostal)                       | libpostal 호환 드롭인 파싱 및 확장 HTTP API                                                            |
| [`@mailwoman/maplibre-geocoder`](https://www.npmjs.com/package/@mailwoman/maplibre-geocoder)       | React 의존성 없는 MapLibre GL JS 지오코더 컨트롤 및 HTTP 어댑터                                        |
| [`@mailwoman/react`](https://www.npmjs.com/package/@mailwoman/react)                               | React 탐색기 컴포넌트 및 헤드리스 훅                                                                   |
| [`@mailwoman/entity-resolution`](https://www.npmjs.com/package/@mailwoman/entity-resolution)       | 데이터셋 간 주소 중복 제거 및 레코드 매칭                                                              |

## 문서

- [문서 및 가이드](https://mailwoman.post)
- [제품 개요](https://mailwoman.post/product)
- [GitHub 저장소](https://github.com/sister-software/mailwoman)

## 라이선스

`AGPL-3.0-only OR LicenseRef-Commercial` 이중 라이선스가 적용됩니다. 상용 라이선스는 AGPL 소스 코드 공개 의무를 면제합니다. 자세한 내용은 [mailwoman.post/license](https://mailwoman.post/license)를 참고하십시오.
