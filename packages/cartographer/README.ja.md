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
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-1d40bc?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/cartographer

Protomaps ベースマップ、Mailwoman のライトおよびダークテーマ、すぐに使える地理空間オーバーレイを活用した MapLibre GL ベクターマップスタイルを構築します。

## インストール

```sh
npm install @mailwoman/cartographer
```

Node.js `^24.22.3 || >=26.13.1` が必要です。

## クイックスタート

Protomaps のプラネットタイルセットから自己完結型の MapLibre GL スタイルを生成します:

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

## 機能

- **スタンドアロンベースマップスタイル（`createBasemapStyle`、`createNativeBasemapStyle`）:** Protomaps 標準フレーバー（`light`、`dark`、`white`、`grayscale`、`black`）および Mailwoman の `mailwoman`・`mailwoman-dark` テーマ向けに、ローカライズされたラベル付きの単一ソース MapLibre GL `StyleSpecification` オブジェクトを生成します。
- **マルチソーススタイル合成（`StyleSpecificationComposer`）:** ベースベクタータイルに、道路・建物・土地被覆・樹木・水深・地形 DEM の各オプションソースを合成し、分割タイルセットが省略された場合はベースタイルセットへフォールバックします。
- **カスタムパレットとテーマ（`MailwomanBaseFlavor`、`MailwomanDarkFlavor`、`GuideMapPalette`）:** 日本の案内地図に着想を得たライト・ダークフレーバーと、フォント・スプライト・カラー用のヘルパーを提供します。
- **地理空間オーバーレイ:** 米国国勢調査局 US Census TIGER の国勢調査区および街区（`TIGERLayers`）と FCC ブロードバンド利用可能区分（`BroadbandDataCollectionLayers`、`createBDCLayer`）向けの事前構築済み MapLibre レイヤー定義を含みます。
- **タイルヘルパー:** `@mailwoman/cartographer/tiles/*` 配下で TileJSON スキーマおよびタイル座標ユーティリティをエクスポートします。

## ライセンス

`AGPL-3.0-only OR LicenseRef-Commercial` のデュアルライセンスで提供されます。商用ライセンスでは AGPL のソースコード公開義務が免除されます — 詳細は [mailwoman.post/license](https://mailwoman.post/license) をご覧ください。
