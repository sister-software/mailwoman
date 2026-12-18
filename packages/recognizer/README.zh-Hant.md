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

# @mailwoman/recognizer

基於 WebAssembly 的宣告式語法引擎，用於在自由文字中辨識結構化地理格式。透過已編譯的自動機與具型別驗證的資料酬載，偵測座標、網格編碼、地點識別碼、公路路線、結構欄位以及查詢意圖。

僅匯入應用程式所需的語法族，以維持精簡的打包體積。首次呼叫即可零設定同步完成辨識，在 Cloudflare Workers（`workerd`）上會自動解析為靜態 `.wasm` 匯入。

## 安裝

```sh
npm install @mailwoman/recognizer
```

## 快速開始

```ts
import { createRecognizer } from "@mailwoman/recognizer"
import { coordinates } from "@mailwoman/recognizer/coordinates"
import { spatial } from "@mailwoman/recognizer/spatial"

const recognizer = createRecognizer([coordinates, spatial])
const { recognitions } = recognizer.recognize("37.7749, -122.4194")

for (const match of recognitions) {
	if (match.validation.status === "validated") {
		console.log(match.kind, match.validation.payload)
	}
}
```

## 語法族

每個語法族均位於獨立的子路徑匯出下，附帶已編譯自動機與 TypeScript 酬載型別宣告：

| 子路徑                              | 辨識內容                                                                                       |
| ----------------------------------- | ---------------------------------------------------------------------------------------------- |
| `@mailwoman/recognizer/coordinates` | 十進位座標對、度分秒（DMS）座標對、帶標籤座標對、`geo:` URI 以及地圖座標區段                   |
| `@mailwoman/recognizer/spatial`     | Open Location Codes（Plus Codes）、DIGIPIN、Japan Ouranos Spatial ID v1.2 以及 GeoJSON 物件    |
| `@mailwoman/recognizer/identifiers` | H3 網格單元索引、帶前綴的 Geohash、Who's On First ID、Census GEOID 以及 GNIS 參照              |
| `@mailwoman/recognizer/route`       | 涵蓋九種地址系統的國家限定高速公路與路線編號                                                   |
| `@mailwoman/recognizer/structure`   | 字元類別、文字系統組成、權杖類別、區段以及行政區縮寫                                           |
| `@mailwoman/recognizer/intent`      | 空間連接詞（`coffee near me`）、場所限定詞、路線出口以及可行性意圖（純 TypeScript，無需 WASM） |

## 初始化與追蹤

- **零設定預設行為：** 匯入 `@mailwoman/recognizer` 不會執行任何 WebAssembly 作業。首次呼叫 `recognize()` 時會同步具現化內嵌引擎。
- **明確預先載入（`init`）：** 若需非同步預先載入二進位檔，或在限制同步編譯的環境中提供自訂 `WebAssembly.Module`，請呼叫 `await init()`。
- **診斷與前綴檢查：** 將 `{ trace: true }` 傳入 `recognize()` 以檢視自動機步驟與驗證拒絕紀錄，或呼叫 `prefixStatus()` 測試部分比對。

## 相關套件

- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — 國際郵遞區號語法族與 `computeQueryShape`
- [`@mailwoman/spatial`](https://www.npmjs.com/package/@mailwoman/spatial) — 建構於上述辨識結果之上的座標運算與網格解碼器
- [Mailwoman 文件](https://mailwoman.post)

## 授權

採用 `AGPL-3.0-only OR LicenseRef-Commercial` 雙重授權。商業授權可免除 AGPL 原始碼公開義務——詳見 [mailwoman.post/license](https://mailwoman.post/license)。
