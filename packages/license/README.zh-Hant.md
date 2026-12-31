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
