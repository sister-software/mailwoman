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

# @mailwoman/mcp

Claude, Codex, Cursor 또는 모든 MCP 호환 에이전트에 stdio를 통한 오프라인 주소 파싱, 지오코딩, POI 검색, 공간 집계 및 OverpassQL 내보내기 기능을 제공합니다.

`@mailwoman/mcp`는 외부 API 키 없이 로컬 하위 프로세스로 실행되며, 첫 번째 도구 호출 시 모델 가중치와 SQLite 데이터베이스를 지연 로드합니다.

## 빠른 시작

### Claude Code, Claude Desktop 및 Cursor (`mcpServers` JSON)

```json
{
	"mcpServers": {
		"mailwoman": {
			"command": "npx",
			"args": ["-y", "@mailwoman/mcp"],
			"env": {
				"MAILWOMAN_DATA_ROOT": "/path/to/mailwoman-data"
			}
		}
	}
}
```

### Codex CLI (`~/.codex/config.toml`)

```toml
[mcp_servers.mailwoman]
command = "npx"
args = ["-y", "@mailwoman/mcp"]

[mcp_servers.mailwoman.env]
MAILWOMAN_DATA_ROOT = "/path/to/mailwoman-data"
```

또는 npm으로 전역 또는 로컬 설치할 수 있습니다:

```sh
npm install @mailwoman/mcp
```

`npx -y @mailwoman/mcp --help`를 실행하여 CLI 플래그(`--poi-db`, `--poi-rollups-db`, `--telecom`, `--all-tools`, `--version`)를 확인하세요.

## 기본 도구

모든 도구는 MCP 힌트 `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`, `openWorldHint: false`를 선언합니다.

| 도구                        | 용도                                                                              | 필요한 로컬 데이터베이스                                         |
| --------------------------- | --------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `mailwoman_parse`           | 자유 텍스트 우편 주소(또는 `poi: true`인 경우 POI 쿼리)를 파싱합니다              | 일반 파싱에는 불필요. `poi: true`일 때 지명 사전(Gazetteer) 필요 |
| `mailwoman_geocode`         | 도로 수준 지오코딩 캐스케이드를 실행합니다                                        | 지명 사전(`candidate.db` 또는 WOF 추출본)                        |
| `mailwoman_places_in_bbox`  | WGS-84 경계 상자와 교차하는 행정 구역을 나열합니다                                | `admin-global-priority.db`(및 선택적 `wof-polygons*.db`)         |
| `mailwoman_poi_search`      | POI 의도를 추출하고 경계 상자 또는 반경 페이지네이션으로 `poi.db`를 검색합니다    | 지명 사전 및 `poi.db`(`$MAILWOMAN_DATA_ROOT`에서 자동 탐색)      |
| `mailwoman_poi_aggregate`   | 관측된 POI 수, 1인당 비율 및 점유율 기준으로 도시, 지역 또는 국가 순위를 매깁니다 | `poi-rollups.db` 및 `admin-global-priority.db`                   |
| `mailwoman_overpass_export` | 네트워크 요청을 실행하지 않고 POI 쿼리를 국가 범위 OverpassQL로 변환합니다        | 앵커 해석용 지명 사전                                            |
| `mailwoman_layer_manifest`  | 공간 레이어 데이터베이스의 출처 매니페스트와 커버리지 요약을 읽습니다             | `.db` 파일 경로                                                  |

`$MAILWOMAN_DATA_ROOT/db/poi/` 아래에 `poi.db` 또는 `poi-rollups.db`가 있으면 서버가 자동으로 탐색합니다. `mailwoman gazetteer build poi rollups`로 로컬에서 `poi-rollups.db`를 빌드할 수 있습니다.

## 선택적 통신 도구 (`--telecom`)

`args`에 `--telecom`(또는 `--all-tools`)을 전달하면 미국 FCC 광대역 및 신고 사업자 도구 4종도 함께 등록됩니다:

| 도구                             | 용도                                                                    | 필요한 로컬 데이터베이스                                     |
| -------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------ |
| `mailwoman_bdc_filing_landscape` | 인구조사 블록 또는 H3 셀 기준으로 `bdc.db` 신고 현황을 읽습니다         | `bdc.db`                                                     |
| `mailwoman_plausibility_check`   | 신고 및 POI 기록을 바탕으로 주장된 광대역 서비스 제공 여부를 평가합니다 | 선택적 `bdc.db` 및 `poi.db`. `address` 지오코딩 시 지명 사전 |
| `mailwoman_filer_lookup`         | `filer.db`에서 FCC 신고 사업자 식별자 대조표를 읽습니다                 | `filer.db`                                                   |
| `mailwoman_filer_family`         | `filer.db`에서 기업 집단 소속 정보를 읽습니다                           | `filer.db`                                                   |

## 프롬프트 예시

연결되면 에이전트는 로컬 데이터베이스에서 직접 공간 관련 질문에 답합니다:

- `"Find all Chinese restaurants in London"` — 영역 경계 상자 페이지네이션으로 `mailwoman_poi_search`를 호출합니다.
- `"Which cities in the UK have the most Chinese restaurants?"` — 폴리곤 포함 출처와 함께 지역별로 그룹화된 `mailwoman_poi_aggregate`를 호출합니다.
- `"Which European countries have the most Chinese restaurants per capita?"` — Who's On First 인구 분모와 커버리지 진단을 사용하여 `mailwoman_poi_aggregate`를 호출합니다.
- `"Which administrative places intersect -0.2, 51.45, 0.05, 51.55?"` — 폴리곤 또는 경계 상자 커버리지 비율과 함께 `mailwoman_places_in_bbox`를 호출합니다.

전체 도구 스키마는 [MCP 가이드](https://mailwoman.post/guides/use-mcp) 및 [POI 집계 가이드](https://mailwoman.post/guides/aggregate-pois)를 참조하세요.

## 라이선스

`AGPL-3.0-only OR LicenseRef-Commercial` 이중 라이선스로 제공됩니다. 상용 라이선스는 AGPL 소스 코드 공개 의무를 면제합니다 — 자세한 내용은 [mailwoman.post/license](https://mailwoman.post/license)를 참조하세요.
