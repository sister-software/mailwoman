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

# @mailwoman/codex

依國家/地區區分的郵政地址格式化工具、版面驗證器、規範鍵建構器與郵政參考函式庫。涵蓋 197 個國家與地區，不需網路呼叫或資料庫，並可在 Node、瀏覽器與邊緣 Worker 中執行。

## 安裝

```sh
npm install @mailwoman/codex
```

## 快速開始

```ts
import { formatAddress, formatAddressRow } from "@mailwoman/codex/address/format"

formatAddress(
	{ house_number: "1600", street: "Pennsylvania Ave NW", locality: "Washington", region: "DC", postcode: "20500" },
	"US"
)
// "1600 Pennsylvania Ave NW\nWashington, DC 20500"

formatAddress({ street: "Willy-Brandt-Straße", house_number: "1", locality: "Berlin", postcode: "10557" }, "DE", {
	singleLine: true,
})
// "Willy-Brandt-Straße 1, 10557 Berlin"

formatAddressRow({ locality: "Paris", region: "Île-de-France", postcode: "75008" }, "FR", { singleLine: true })
// { raw: "75008 Paris", components: { postcode: "75008", locality: "Paris" }, unplaced: ["region"], script: "latin" }
```

## 格式化、驗證與比對

- **`formatAddress(components, country, options?)`**（`@mailwoman/codex/address/format`）預設輸出信封多行格式；設定 `singleLine: true` 時，依各國家/地區的單行慣例銜接各行。缺少的元件絕不會留下多餘分隔符號，未知國家/地區則回傳 `""`。
- **`formatAddressRow(components, country, options?)`**（`@mailwoman/codex/address/format`）回傳格式化後的字串，以及已配置的元件、該國家/地區版面略過的 `unplaced` 標籤與選用的文字排序。
- **`validateRequiredComponents(components, country, options?)`**（`@mailwoman/codex/address/validate`）檢查元件對應表是否滿足某國家/地區已註冊郵政版面的所有必填欄位。
- **`canonicalKey(components, options?)`**（`@mailwoman/codex/address/key`）產生具決定性、小寫且移除附加符號的比對鍵，以供紀錄關聯使用。
- **`renderAddress(layout, components)`**（`@mailwoman/codex/address/render`）回傳附帶標籤的 `AddressPiece[]` 區段，適用於語法標示或自訂 UI 轉譯器。

```ts
import { canonicalKey } from "@mailwoman/codex/address/key"
import { validateRequiredComponents } from "@mailwoman/codex/address/validate"

validateRequiredComponents(
	{ house_number: "1600", street: "Pennsylvania Ave NW", locality: "Washington", region: "DC", postcode: "20500" },
	"US"
)
// { status: "valid", country: "US", missing: [], ... }

canonicalKey({
	house_number: "123",
	street: "Main",
	street_suffix: "St",
	locality: "Portland",
	region: "OR",
	postcode: "97201",
})
// "123|main|st|portland|or|97201"
```

## 各國參考表

根匯出提供主要地址體系（`us`、`fr`、`gb`、`de`、`ca`、`au`、`jp`、`nz`）的規範郵政資料表與品牌型別：

```ts
import { fr, us } from "@mailwoman/codex"

us.matchTrailingSuffix("Amphitheatre Pkwy")
// { canonical: "PARKWAY", matched: "Pkwy" }

fr.departementOfCodePostal("75008")
// "75"
```

| 命名空間 | 內容                                                                                 |
| -------- | ------------------------------------------------------------------------------------ |
| `us`     | USPS Pub 28 街道後綴、方位詞、單位標示、軍郵地址、ZIP 類型、州代碼                   |
| `fr`     | La Poste 郵遞區號輔助函式、CEDEX 規則、省（département）與大區（région）表、街道類型 |
| `gb`     | Royal Mail 郵遞區號輔助函式、構成國、郵政城鎮慣例                                    |
| `de`     | Deutsche Post 郵遞區號（Postleitzahl）輔助函式、邦（Bundesland）代碼、街道後綴       |
| `ca`     | Canada Post 郵遞區號輔助函式、省代碼、都會與鄉村 FSA 檢查                            |
| `au`     | Australia Post 郵遞區號輔助函式與州縮寫                                              |
| `jp`     | 日本都道府縣表與地址輔助函式                                                         |
| `nz`     | 紐西蘭郵遞區號與地區輔助函式                                                         |

地址行骨架源自 Google 的 [libaddressinput](https://github.com/google/libaddressinput)（Apache-2.0）與 UPU S42 範本。

## 相關套件

- [`mailwoman`](https://www.npmjs.com/package/mailwoman) — 將自由文字地址解析為結構化元件
- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — 郵遞區號語法驗證、區段偵測與粒度層級
- [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver) — 依地名錄解析結構化地址樹
- [Mailwoman 文件](https://mailwoman.post)

## 授權條款

採用 `AGPL-3.0-only OR LicenseRef-Commercial` 雙重授權。商業授權可豁免 AGPL 的原始碼公開義務 — 請參閱 [mailwoman.post/license](https://mailwoman.post/license)。
