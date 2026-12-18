<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-1d40bc?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/map-tui

直接在終端機中探索向量地圖——或透過程式從任何本機或遠端 [PMTiles](https://protomaps.com/) 封存檔繪製點字 `MapFrame` 網格。

`@mailwoman/map-tui` 會解碼 Mapbox Vector Tiles、套用可見底圖圖層的樣式，並輸出純字元網格影格而不直接寫入 `stdout`。您可以直接使用互動式終端機瀏覽器，或將影格嵌入 Ink 與自訂 TUI 中。

## 快速開始

針對任何本機 `.pmtiles` 檔案或 `https://` 封存檔啟動互動式終端機地圖瀏覽器：

```sh
npx @mailwoman/map-tui --tiles planet.pmtiles --lat 45.5034 --lon -122.6023 --zoom 12
```

或將其安裝為函式庫：

```sh
npm install @mailwoman/map-tui
```

需要 Node.js 24+（`^24.22.3 || >=26.13.1`）。

## 程式化使用方式

使用 `TileSource.open` 開啟本機或遠端 PMTiles 封存檔，使用 `MapRenderer` 繪製檢視區，並將傳回的 `MapFrame` 轉換為 ANSI 行（或直接讀取其 `chars` 與 `colors` 緩衝區）：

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

## 互動式瀏覽器控制

CLI 會在替代螢幕上開啟以保留終端機的捲動歷史紀錄，並在離開時還原終端機狀態。

### 鍵盤

| 按鍵                 | 操作                 |
| -------------------- | -------------------- |
| `←` `↑` `↓` `→`      | 平移檢視區的八分之一 |
| `h` `j` `k` `l`      | 平移（Vim 快捷鍵）   |
| `+` `=` `a`          | 放大一級             |
| `-` `_` `z`          | 縮小一級             |
| `q`, `Esc`, `Ctrl+C` | 離開                 |

### 滑鼠

在會回報滑鼠事件的終端機中，滾動滾輪可朝指標方向縮放、拖曳可平移地圖，點擊可將檢視區置中於該儲存格。

### CLI 旗標

| 旗標                  | 用途                                                             |
| --------------------- | ---------------------------------------------------------------- |
| `--tiles <path\|url>` | 本機 `.pmtiles` 路徑或 `https://` URL（預設 `$MAILWOMAN_TILES`） |
| `--lat <deg>`         | 初始中心緯度（預設 `0`）                                         |
| `--lon <deg>`         | 初始中心經度（預設 `0`）                                         |
| `--zoom <level>`      | 初始縮放層級，`0`–`24`（預設 `2`）                               |
| `--help`, `-h`        | 顯示旗標與按鍵對應                                               |
| `--version`, `-v`     | 顯示套件版本                                                     |

## 圖磚封存檔

本套件不內含任何地圖圖磚，讓您能自行掌控覆蓋範圍與託管方式。請從 [protomaps.com/downloads](https://protomaps.com/downloads) 下載每日全球或區域建置。任何符合 [protomaps-basemap](https://github.com/protomaps/basemaps) 圖層結構（`earth`、`water`、`roads`、`boundaries`、`places` 等）的封存檔都會自動繪製。

## 授權條款

採 `AGPL-3.0-only OR LicenseRef-Commercial` 雙重授權。商業授權可免除 AGPL 原始碼共享義務——詳見 [mailwoman.post/license](https://mailwoman.post/license)。
