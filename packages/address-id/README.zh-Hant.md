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

# @mailwoman/address-id

將任何經正規化與地理編碼的地址轉換為穩定、依內容定址的主鍵，可直接用於 `GROUP BY` 或 `JOIN ON`。同一地點的兩筆紀錄無須中央註冊表、序號產生器或模糊比對流程，即可產生相同的鍵值。

## 安裝

```sh
npm install @mailwoman/address-id
```

## 快速開始

```ts
import { createPostalAddressConcordance, createPostalAddressID, parsePostalAddressID } from "@mailwoman/address-id"

const id = createPostalAddressID({
	address: "10 Rue de Rivoli, 75001 Paris",
	coordinate: { latitude: 48.8566, longitude: 2.3522 },
	country: "FR",
})
// "fr.891fb466257ffff.…"

const concordance = createPostalAddressConcordance({
	address: "100 Congress Ave, Austin, TX 78701",
	coordinate: { latitude: 30.2672, longitude: -97.7431 },
	country: "US",
	region: "TX",
	externalID: "nad-uuid-1234",
	externalSource: "usgov-nad",
})

parsePostalAddressID(concordance.id)
// { country: "us", region: "tx", state: "tx", cell: "89489e34677ffff", hash: "…" }
```

## 鍵值格式

鍵值格式為 `<cc>[-<region>].<H3-cell>.<hash>`（省略 `country` 時為 `<state>.<H3-cell>.<hash>`）：

- **範圍前綴** — ISO 3166-1 alpha-2 國家／地區代碼搭配選用的行政區劃（`fr`、`us-tx`、`jp-13`），依序排列以利範圍掃描。
- **H3 格網** — 解析度 9 的六邊形（邊長約 174 公尺），可吸收不同地理編碼器間的細微座標偏移。
- **內容雜湊** — 對經 [`@mailwoman/normalize`](https://www.npmjs.com/package/@mailwoman/normalize) 規範化後的地址取 64 位元 SHA-256 前綴，使大小寫與標點差異產生相同雜湊值。

若還需要針對拼字錯誤或不完整紀錄進行模糊比對，請將 `createPostalAddressID` 搭配 [`@mailwoman/match`](https://www.npmjs.com/package/@mailwoman/match) 使用。

## 授權

採用 `AGPL-3.0-only OR LicenseRef-Commercial` 雙重授權。商業授權免除 AGPL 原始碼分享義務——請見 [mailwoman.post/license](https://mailwoman.post/license)。
