<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-1d40bc?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/map-tui

直接在终端中浏览矢量地图——或以编程方式从任意本地或远程 [PMTiles](https://protomaps.com/) 归档渲染盲文点阵 `MapFrame` 网格。

`@mailwoman/map-tui` 解码 Mapbox Vector Tiles，为可见底图图层设置样式，并输出纯字符网格帧而不直接写入 `stdout`。既可开箱即用运行交互式终端浏览器，也可将帧嵌入 Ink 和自定义 TUI 中。

## 快速开始

针对任意本地 `.pmtiles` 文件或 `https://` 归档启动交互式终端地图浏览器：

```sh
npx @mailwoman/map-tui --tiles planet.pmtiles --lat 45.5034 --lon -122.6023 --zoom 12
```

或作为库安装：

```sh
npm install @mailwoman/map-tui
```

需要 Node.js 24+（`^24.22.3 || >=26.13.1`）。

## 编程用法

使用 `TileSource.open` 打开本地或远程 PMTiles 归档，使用 `MapRenderer` 渲染视口，并将返回的 `MapFrame` 转换为 ANSI 行（或直接读取其 `chars` 和 `colors` 缓冲区）：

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

## 交互式浏览器控制

CLI 会在备用屏幕中打开，从而保留终端回滚缓冲区，并在退出时恢复终端状态。

### 键盘

| 按键                 | 操作               |
| -------------------- | ------------------ |
| `←` `↑` `↓` `→`      | 平移视口的八分之一 |
| `h` `j` `k` `l`      | 平移（Vim 键位）   |
| `+` `=` `a`          | 放大一级           |
| `-` `_` `z`          | 缩小一级           |
| `q`, `Esc`, `Ctrl+C` | 退出               |

### 鼠标

在支持上报鼠标事件的终端中，滚动滚轮可向指针位置缩放，拖动可平移地图，点击可将视口居中到对应单元格。

### CLI 选项

| 选项                  | 用途                                                             |
| --------------------- | ---------------------------------------------------------------- |
| `--tiles <path\|url>` | 本地 `.pmtiles` 路径或 `https://` URL（默认 `$MAILWOMAN_TILES`） |
| `--lat <deg>`         | 初始中心纬度（默认 `0`）                                         |
| `--lon <deg>`         | 初始中心经度（默认 `0`）                                         |
| `--zoom <level>`      | 初始缩放级别，`0`–`24`（默认 `2`）                               |
| `--help`, `-h`        | 打印选项与快捷键说明                                             |
| `--version`, `-v`     | 打印包版本                                                       |

## 瓦片归档

本包不内置任何地图瓦片，以便您自行控制覆盖范围与托管方式。可从 [protomaps.com/downloads](https://protomaps.com/downloads) 下载每日全球或区域构建。任何符合 [protomaps-basemap](https://github.com/protomaps/basemaps) 图层架构（`earth`、`water`、`roads`、`boundaries`、`places` 等）的归档都会自动渲染。

## 许可证

采用 `AGPL-3.0-only OR LicenseRef-Commercial` 双重许可。商业许可免除 AGPL 源代码共享义务——详见 [mailwoman.post/license](https://mailwoman.post/license)。
