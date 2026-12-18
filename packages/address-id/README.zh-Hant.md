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
