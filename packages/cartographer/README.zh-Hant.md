<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-active.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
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
