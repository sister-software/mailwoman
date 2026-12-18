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

# @mailwoman/cartographer

基于 Protomaps 底图、Mailwoman 浅色与深色主题以及开箱即用的地理空间叠加层，构建 MapLibre GL 矢量地图样式。

## 安装

```sh
npm install @mailwoman/cartographer
```

需要 Node.js `^24.22.3 || >=26.13.1`。

## 快速开始

从 Protomaps 全球瓦片集创建自包含的 MapLibre GL 样式：

```ts
import { createBasemapStyle, createNativeBasemapStyle } from "@mailwoman/cartographer"

const standalone = createBasemapStyle({
	style: "mailwoman",
	lang: "en",
	tileJSON: {
		tiles: ["https://tiles.mailwoman.post/planet.v4/{z}/{x}/{y}.mvt"],
		minzoom: 0,
		maxzoom: 15,
	},
})

const mapStyle = createNativeBasemapStyle({
	tiles: ["https://tiles.mailwoman.post/planet.v4/{z}/{x}/{y}.mvt"],
	colorMode: "dark",
	variant: "street",
	lang: "ja",
})
```

## 功能特性

- **独立底图样式（`createBasemapStyle`、`createNativeBasemapStyle`）：** 为 Protomaps 内置风格（`light`、`dark`、`white`、`grayscale`、`black`）以及 Mailwoman 的 `mailwoman` 和 `mailwoman-dark` 主题生成带本地化标注的单数据源 MapLibre GL `StyleSpecification` 对象。
- **多数据源样式组合（`StyleSpecificationComposer`）：** 将基础矢量瓦片与可选的街道、建筑、地表覆盖、树木、水深测量及地形 DEM 数据源组合，并在省略拆分瓦片集时自动回退至基础瓦片集。
- **自定义调色板与主题（`MailwomanBaseFlavor`、`MailwomanDarkFlavor`、`GuideMapPalette`）：** 提供灵感源自日本导览地图的浅色与深色风格，并附带字体、雪碧图（sprite）与配色辅助工具。
- **地理空间叠加层：** 内置适用于美国人口普查局 US Census TIGER 普查区与街区（`TIGERLayers`）以及 FCC 宽带可用性分级（`BroadbandDataCollectionLayers`、`createBDCLayer`）的预构建 MapLibre 图层定义。
- **瓦片辅助工具：** 在 `@mailwoman/cartographer/tiles/*` 下导出 TileJSON 模式与瓦片坐标工具。

## 许可证

采用 `AGPL-3.0-only OR LicenseRef-Commercial` 双重许可。商业许可豁免 AGPL 的源代码共享义务——详见 [mailwoman.post/license](https://mailwoman.post/license)。
