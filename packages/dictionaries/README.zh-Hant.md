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

# @mailwoman/dictionaries

在 Node 中直接存取內建的多語系地址詞典與各國郵政中繼資料，無須管理上游下載。可直接解析詞典檔案路徑，或透過一次函式呼叫讀取特定語言的停用詞。

## 安裝

```sh
npm install @mailwoman/dictionaries
```

## 快速開始

```ts
import { readLibPostalSingleWordStopwords, resourceDictionaryPath, sslAddressSpecsPath } from "@mailwoman/dictionaries"

const stopwords = await readLibPostalSingleWordStopwords("fr")
// Set { "la", "le", "des", … }

const streetTypesFile = resourceDictionaryPath("libpostal", "en", "street_types.txt")
const countryMetadataDir = sslAddressSpecsPath().toString()
```

## 內建資料

- **libpostal 詞典** — `libpostal` 下依語言分類的街道類型、方位詞、單元詞與停用詞。
- **Google libaddressinput 中繼資料** — 透過 `sslAddressSpecsPath()` 取得各國的地址格式與郵遞區號規範。
- **精選參考表** — `internal` 下的補充郵政與地名參考表。

所有路徑輔助函式皆透過套件資訊清單解析，因此路徑在本地檢出與已安裝的 `node_modules` 中運作完全一致。

## 資料出處

- [libpostal](https://github.com/openvenues/libpostal) 詞典 — MIT (© 2015 openvenues)。
- Google [libaddressinput](https://github.com/google/libaddressinput) 地址中繼資料 — Apache-2.0。
- 衍生自 [Who's On First](https://whosonfirst.org/) 的參考表 — 請參閱 [whosonfirst.org/docs/licenses](https://www.whosonfirst.org/docs/licenses/)。

## 授權條款

採用 `AGPL-3.0-only OR LicenseRef-Commercial` 雙重授權。商業授權可免除 AGPL 原始碼公開義務——請參閱 [mailwoman.post/license](https://mailwoman.post/license)。
