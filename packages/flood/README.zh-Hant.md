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

# @mailwoman/flood

以建物屋頂級精確度查詢英國環境署（Environment Agency）英格蘭地區規劃洪水地圖（Flood Map for Planning）的分區指定。此套件提供基於未簡化官方多邊形的快速 H3 索引 SQLite 讀取器，以及 `flood.db` 的建置管線。

## 安裝

```sh
npm install @mailwoman/flood
```

需要 Node.js `^24.22.3 || >=26.13.1`。

## 快速開始

```ts
import { FloodZoneLookup } from "@mailwoman/flood"

using lookup = new FloodZoneLookup({
	databasePath: "/path/to/flood.db",
})

const reading = lookup.lookup(51.5007, -0.1246)
console.log(reading.kind, reading.zoneCode, reading.definition?.label)
```

## 查詢結果

讀取器嚴格區分已指定分區、已指定無分區與未測繪區域：

| 類型                 | 含義                                                                   |
| -------------------- | ---------------------------------------------------------------------- |
| `designated`         | 環境署於該座標指定了 `FZ2` 或 `FZ3`，並已針對未簡化多邊形環完成驗證。  |
| `designated_absence` | 該點位於英格蘭已測繪範圍內，但不在 `FZ2` 與 `FZ3` 內（Flood Zone 1）。 |
| `unknown`            | 該點位於英格蘭覆蓋範圍之外（例如威爾斯、蘇格蘭或北愛爾蘭）。           |

每筆結果皆為對官方地圖分區的陳述，而非針對個別房產的風險評估。Flood Zone 1 不對地表水、地下水、下水道故障或防洪設施後方的剩餘風險作出任何聲明。每筆結果均在 `reading.limits` 中包含官方聲明的限制條件。

## 建置資料庫

先安裝一次英國 OSTN15 基準網格，使 OSGB36 至 WGS84 的重投影保持公尺級精度，再使用 [`mailwoman`](https://www.npmjs.com/package/mailwoman) CLI 針對環境署的 OGC API Features 服務建置並驗證資料庫：

```sh
projsync --area-of-use "United Kingdom"
mailwoman gazetteer build flood --verify
```

## 資料署名

Flood Map for Planning 資料與英國國家統計局（Office for National Statistics）英格蘭邊界依 Open Government Licence v3.0 發布。任何對 `flood.db` 結果的再散佈或公開展示皆須包含下列兩項署名聲明：

> © Environment Agency copyright and/or database right 2025. All rights reserved.

> Contains National Statistics data © Crown copyright and database right 2025. Contains OS data © Crown copyright and database right 2025.

## 授權條款

採用 `AGPL-3.0-only OR LicenseRef-Commercial` 雙重授權。商業授權可免除 AGPL 原始碼分享義務 — 請參閱 [mailwoman.post/license](https://mailwoman.post/license)。
