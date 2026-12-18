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

# @mailwoman/cartographer

使用 Protomaps 底圖、Mailwoman 淺色與深色主題，以及現成的地理空間疊加圖層，建置 MapLibre GL 向量地圖樣式。

## 安裝

```sh
npm install @mailwoman/cartographer
```

需要 Node.js `^24.22.3 || >=26.13.1`。

## 快速開始

從 Protomaps 全球圖磚集建立自包含的 MapLibre GL 樣式：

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

## 功能特色

- **獨立底圖樣式（`createBasemapStyle`、`createNativeBasemapStyle`）：** 為 Protomaps 內建風格（`light`、`dark`、`white`、`grayscale`、`black`）以及 Mailwoman 的 `mailwoman` 與 `mailwoman-dark` 主題產生具備在地化標註的單一資料來源 MapLibre GL `StyleSpecification` 物件。
- **多資料來源樣式組合（`StyleSpecificationComposer`）：** 將基礎向量圖磚與選用的街道、建築、地表覆蓋、樹木、水深測量及地形 DEM 資料來源組合，並在省略拆分圖磚集時自動回退至基礎圖磚集。
- **自訂調色盤與主題（`MailwomanBaseFlavor`、`MailwomanDarkFlavor`、`GuideMapPalette`）：** 提供靈感源自日本導覽地圖的淺色與深色風格，並隨附字型、精靈圖（sprite）與色彩輔助工具。
- **地理空間疊加圖層：** 內建適用於美國人口普查局 US Census TIGER 普查區與街區（`TIGERLayers`）及 FCC 寬頻可用性分級（`BroadbandDataCollectionLayers`、`createBDCLayer`）的預建置 MapLibre 圖層定義。
- **圖磚輔助工具：** 於 `@mailwoman/cartographer/tiles/*` 匯出 TileJSON 結構描述與圖磚座標公用程式。

## 授權

採 `AGPL-3.0-only OR LicenseRef-Commercial` 雙重授權。商業授權可豁免 AGPL 的原始碼公開義務——詳見 [mailwoman.post/license](https://mailwoman.post/license)。
