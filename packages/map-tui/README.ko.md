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

# @mailwoman/map-tui

터미널에서 바로 벡터 지도를 탐색하거나, 로컬 또는 원격 [PMTiles](https://protomaps.com/) 아카이브에서 점자 `MapFrame` 그리드를 프로그래밍 방식으로 렌더링할 수 있습니다.

`@mailwoman/map-tui`는 Mapbox Vector Tiles를 디코딩하고 표시되는 베이스맵 레이어에 스타일을 적용하며, `stdout`에 직접 쓰지 않고 순수 문자 그리드 프레임을 출력합니다. 대화형 터미널 브라우저를 바로 사용하거나 Ink 및 커스텀 TUI 안에 프레임을 임베드할 수 있습니다.

## 빠른 시작

로컬 `.pmtiles` 파일이나 `https://` 아카이브를 대상으로 대화형 터미널 지도 브라우저를 실행합니다.

```sh
npx @mailwoman/map-tui --tiles planet.pmtiles --lat 45.5034 --lon -122.6023 --zoom 12
```

또는 라이브러리로 설치할 수 있습니다.

```sh
npm install @mailwoman/map-tui
```

Node.js 24+(`^24.22.3 || >=26.13.1`)가 필요합니다.

## 프로그래밍 방식 사용법

`TileSource.open`으로 로컬 또는 원격 PMTiles 아카이브를 열고 `MapRenderer`로 뷰포트를 렌더링한 뒤, 반환된 `MapFrame`을 ANSI 줄로 변환(또는 `chars`와 `colors` 버퍼를 직접 읽기)할 수 있습니다.

```ts
import { frameToANSILines, MapRenderer, TileSource } from "@mailwoman/map-tui"

await using source = await TileSource.open("planet.pmtiles")
const renderer = new MapRenderer(source)

const frame = await renderer.renderFrame(
	{
		centerLon: -122.6023,
		centerLat: 45.5034,
		zoom: 12,
		columns: 80,
		rows: 24,
	},
	{
		markers: [{ lon: -122.6023, lat: 45.5034, char: "●" }],
	}
)

for (const line of frameToANSILines(frame)) {
	console.log(line)
}
```

## 대화형 브라우저 제어

CLI는 대체 화면(alternate screen)에서 열리므로 터미널 스크롤백이 그대로 유지되며 종료 시 터미널 상태를 복원합니다.

### 키보드

| 키                   | 동작                  |
| -------------------- | --------------------- |
| `←` `↑` `↓` `→`      | 뷰포트의 1/8만큼 이동 |
| `h` `j` `k` `l`      | 이동 (Vim 키 바인딩)  |
| `+` `=` `a`          | 한 단계 확대          |
| `-` `_` `z`          | 한 단계 축소          |
| `q`, `Esc`, `Ctrl+C` | 종료                  |

### 마우스

마우스 이벤트를 보고하는 터미널에서는 휠을 스크롤해 포인터 방향으로 확대/축소하고, 드래그하여 이동하며, 클릭하여 해당 셀을 뷰포트 중앙에 맞출 수 있습니다.

### CLI 플래그

| 플래그                | 용도                                                                  |
| --------------------- | --------------------------------------------------------------------- |
| `--tiles <path\|url>` | 로컬 `.pmtiles` 경로 또는 `https://` URL (기본값: `$MAILWOMAN_TILES`) |
| `--lat <deg>`         | 초기 중심 위도 (기본값 `0`)                                           |
| `--lon <deg>`         | 초기 중심 경도 (기본값 `0`)                                           |
| `--zoom <level>`      | 초기 줌 레벨, `0`–`24` (기본값 `2`)                                   |
| `--help`, `-h`        | 플래그와 키 바인딩 출력                                               |
| `--version`, `-v`     | 패키지 버전 출력                                                      |

## 타일 아카이브

이 패키지는 사용자가 직접 커버리지와 호스팅을 제어할 수 있도록 지도 타일을 번들링하지 않습니다. [protomaps.com/downloads](https://protomaps.com/downloads)에서 일별 전 세계 또는 지역 빌드를 다운로드하세요. [protomaps-basemap](https://github.com/protomaps/basemaps) 레이어 스키마(`earth`, `water`, `roads`, `boundaries`, `places` 등)를 따르는 모든 아카이브가 자동으로 렌더링됩니다.

## 라이선스

`AGPL-3.0-only OR LicenseRef-Commercial` 이중 라이선스로 제공됩니다. 상용 라이선스는 AGPL 소스 코드 공개 의무를 면제합니다 — [mailwoman.post/license](https://mailwoman.post/license)를 참고하세요.
