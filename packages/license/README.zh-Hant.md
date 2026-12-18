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

# @mailwoman/license

評估第三方地理空間資料授權條款允許執行的操作、彙總 SPDX 運算式的義務，並處理 Mailwoman 平台授權憑證、訓練授權與模型溯源清單——僅以 `zod` 作為唯一的執行期相依套件。

## 安裝

```sh
npm install @mailwoman/license
```

## 快速開始

```ts
import { LicenseAction } from "@mailwoman/license/actions"
import { summarizeLicense } from "@mailwoman/license/obligations"
import { evaluateLicense } from "@mailwoman/license/tree"

summarizeLicense("ODbL-1.0 AND CC-BY-4.0").obligations
// ["attribution", "share_alike"]

const verdict = evaluateLicense(
	{ action: LicenseAction.Ingest, offering: null, sources: [{ source: "example", licenseID: "example-license" }] },
	{ licenses: [] }
)
// { verdict: "unknown", sources: [{ problems: ['license "example-license" is not declared in the register'], … }], … }
```

## 核心模組

將您自己的資料來源註冊表與授權判定傳入評估器。子路徑將資料權利規則與產品授權分開：

- **資料權利與 SPDX** — `decision`、`operations`、`actions`、`tree`、`obligations`、`expression`、`record`、`policy`、`admission`、`reservation`、`refusals`、`mixed` 與 `quote`（包含用於在日誌與文件中安全遮罩資料列的 `quoteRow()`）。
- **產品授權資料** — `product/token`、`product/trust`、`product/entitlement`、`product/provenance`、`product/agreement`、`product/plans`、`product/expiry` 與 `product/dates` 定義了 `mwl1` 平台金鑰、`mwt1` 訓練授權、信任註冊表與 `TRAINING.json` 溯源結構描述。

授權摘要僅供技術輔助使用，不構成法律意見。

## 授權條款

採 `AGPL-3.0-only OR LicenseRef-Commercial` 雙重授權。商業授權可免除 AGPL 原始碼共享義務——詳見 [mailwoman.post/license](https://mailwoman.post/license)。
