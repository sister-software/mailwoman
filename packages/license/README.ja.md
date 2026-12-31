<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-active.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/license

サードパーティの地理空間データライセンスで許可される操作を評価し、SPDX 式の義務を要約し、Mailwoman プラットフォームのライセンストークン、学習権限（training grants）、モデル来歴マニフェストを扱います。ランタイム依存パッケージは `zod` のみです。

## インストール

```sh
npm install @mailwoman/license
```

## クイックスタート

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

## 主なモジュール

独自のソースレジスターとライセンス判定を評価器へ渡して使用します。サブパスによりデータ権利ルールと製品ライセンスが分離されています。

- **データ権利と SPDX** — `decision`、`operations`、`actions`、`tree`、`obligations`、`expression`、`record`、`policy`、`admission`、`reservation`、`refusals`、`mixed`、および `quote`（ログやドキュメントでの安全な行マスキングを行う `quoteRow()` を含む）。
- **製品ライセンスデータ** — `product/token`、`product/trust`、`product/entitlement`、`product/provenance`、`product/agreement`、`product/plans`、`product/expiry`、および `product/dates` は、`mwl1` プラットフォームキー、`mwt1` 学習権限、トラストレジスター、`TRAINING.json` 来歴スキーマを定義します。

ライセンスの要約は技術的な補助であり、法的助言を構成するものではありません。

## ライセンス

`AGPL-3.0-only OR LicenseRef-Commercial` のデュアルライセンスで提供されます。商用ライセンスでは AGPL のソースコード公開義務が免除されます — 詳細は [mailwoman.post/license](https://mailwoman.post/license) を参照してください。
