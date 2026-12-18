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

# @mailwoman/coastal

在選定的管理情境、時間尺度與氣候變遷裕度下，依任意座標查詢英格蘭 Environment Agency 的 National Coastal Erosion Risk Mapping (NCERM) 資料。本套件提供以 H3 建立索引的高速 SQLite 讀取器與 `coastal-england.db` 的建置管線。

## 安裝

```sh
npm install @mailwoman/coastal
```

需要 Node.js `^24.22.3 || >=26.13.1`。

## 快速開始

```ts
import { CoastalErosionLookup, DEFAULT_NCERM_SCENARIO } from "@mailwoman/coastal"

using lookup = new CoastalErosionLookup({
	databasePath: "/path/to/coastal-england.db",
})

const reading = lookup.lookup(50.7433, 0.2003, DEFAULT_NCERM_SCENARIO)

if (reading.kind === "designated") {
	for (const zone of reading.designations) {
		console.log(zone.distanceM, zone.defenceType, zone.policy)
	}
}

const instability = lookup.groundInstabilityAt(50.7433, 0.2003)
```

## 讀數與情境

每次查詢皆需指定情境鍵值，並回傳 `designated` 或 `unknown`。無法辨識的情境鍵值會擲出錯誤，確保拼寫錯誤不會被誤判為空結果。

| 類型         | 意義                                                 |
| ------------ | ---------------------------------------------------- |
| `designated` | 所請求情境下至少有一個官方侵蝕多邊形包含該座標。     |
| `unknown`    | 該情境下沒有侵蝕多邊形包含該點。此讀數絕不代表安全。 |

NCERM 未發佈已測繪範圍邊界，因此本圖層沒有 `designated_absence` 讀數。位於所有多邊形之外的座標可能位處內陸，或位於未測繪的海岸線上。

十二種情境涵蓋三個軸向，鍵名不含 `NCERM_` 前綴（例如 `NFI_2055_0CC` 或 `SMP_2105_95CC`，其中 `DEFAULT_NCERM_SCENARIO` 設為 `NFI_2055_0CC`）：

| 軸向     | 值                                                                          |
| -------- | --------------------------------------------------------------------------- |
| 管理情境 | `NFI`（無未來干預）或 `SMP`（已落實 Shoreline Management Plans）            |
| 時間尺度 | `2055`（中期）或 `2105`（長期）                                             |
| 氣候裕度 | `0CC`（現況）、`70CC`（UKCP18 RCP8.5 第 70 百分位）、`95CC`（第 95 百分位） |

地層不穩定性多邊形描述另一項獨立災害，儲存在獨立資料表中，僅透過 `groundInstabilityAt(latitude, longitude)` 提供查詢。

## 建置資料庫

先安裝一次英國 OSTN15 基準網格，讓 OSGB36 轉 WGS84 的重新投影保持公尺級精度，接著使用 [`mailwoman`](https://www.npmjs.com/package/mailwoman) CLI 建置並對照 Environment Agency 的 OGC API Features 服務進行驗證：

```sh
projsync --area-of-use "United Kingdom"
mailwoman gazetteer build coastal --verify
```

## 資料出處標示

英格蘭 NCERM 資料依據 Open Government Licence v3.0 發佈。任何對 `coastal-england.db` 結果的再散佈或公開展示皆須包含以下出處標示：

> © Environment Agency copyright and/or database right 2025. All rights reserved.

Environment Agency 聲明 NCERM 資料無法提供個別房產的詳細資訊，亦不對洪患作出任何陳述。每筆讀數皆會在 `reading.limits` 中附帶主管機關的產品限制說明。

## 授權條款

採用 `AGPL-3.0-only OR LicenseRef-Commercial` 雙重授權。商業授權可免除 AGPL 原始碼分享義務——請參閱 [mailwoman.post/license](https://mailwoman.post/license)。
