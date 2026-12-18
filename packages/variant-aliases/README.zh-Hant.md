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

# @mailwoman/variant-aliases

依據呼叫端的語系（locale），將區域俗語與在地品牌名稱對應至規範的設施類別與品牌顯示名稱。在澳洲將 `servo` 對應為 `fuel`，在日本將 `マクド` 對應為 `McDonald's`，在魁北克將 `PFK` 對應為 `KFC`，查詢時無須任何外部相依項目。

## 安裝

```sh
npm install @mailwoman/variant-aliases
```

## 快速開始

```ts
import { lookupVariantAliases } from "@mailwoman/variant-aliases"

const matches = lookupVariantAliases("servo", "en-AU")

for (const { alias, confidence } of matches) {
	const value = alias.kind === "amenity" ? alias.category : alias.brand
	console.log(value, confidence) // fuel 1
}
```

設施別名會解析為類別（例如 `fuel`）。品牌別名會解析為顯示名稱（例如 `McDonald's`）。

## 語系比對

`lookupVariantAliases` 會移除前後空白、將輸入轉為小寫，並將整個片語與內建別名表進行比對。它絕不會從較長的查詢中擷取子字串，也不會套用模糊比對。

| 語系關係         | 信心度 |
| ---------------- | ------ |
| 完全相符語系標籤 | `1`    |
| 共用語言子標籤   | `0.5`  |
| 不同語言         | 不相符 |

語系比較區分大小寫，因此請傳入大小寫一致的 BCP 47 標籤（例如 `en-AU` 或 `fr-CA`）。例如，在 `en-US` 下查詢 `servo` 仍會透過語言回退比對到 `en-AU` 項目，信心度為 `0.5`。

## API

- `lookupVariantAliases(text, locale)` 會依信心度由高至低回傳符合的別名。
- `resolveLocaleScope(locales, locale)` 直接評估語系範圍比對。`null` 語系清單代表無限制，而具範圍限制的項目若未偵測到語系則回傳 `null`。
- `getAllAliases()` 回傳所有內建的唯讀別名紀錄。
- `VARIANT_ALIAS_VERSION` 識別內建表格的版本。

如需完整的類別與品牌分類體系查詢，請參閱 [`@mailwoman/poi-taxonomy`](https://www.npmjs.com/package/@mailwoman/poi-taxonomy)。

## 授權

採用 `AGPL-3.0-only OR LicenseRef-Commercial` 雙重授權。商業授權免除 AGPL 原始碼分享義務——請見 [mailwoman.post/license](https://mailwoman.post/license)。
