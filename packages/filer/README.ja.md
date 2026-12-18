<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-1d40bc?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/filer

米国のブロードバンドおよび電気通信事業者（ファイラー）を、FCC Registration Numbers (FRNs)、Form 499 ファイラー ID、BDC プロバイダー ID、および企業グループ（持株会社系列）を横断して任意の時点基準で解決・相互参照します。

## インストール

```sh
npm install @mailwoman/filer
```

Node.js `^24.22.3 || >=26.13.1` が必要です。

## クイックスタート

```ts
import { familyRollup, filerLookup, toFRN, type FilerDatabase } from "@mailwoman/filer"
import { DatabaseClient } from "@mailwoman/sqlite/client"

using db = new DatabaseClient<FilerDatabase>("/path/to/filer.db", { readOnly: true })

const frn = toFRN("0001753557")

if (frn) {
	const result = await filerLookup(db, { frn, asOf: "2026-01-01" })
	console.log(result.identifiers, result.cluster, result.families)

	const families = await familyRollup(db, { nodeID: result.node.node_id, asOf: "2026-01-01" })
	console.log(families)
}
```

## 主な機能

- **識別子横断ルックアップ（`filerLookup`）：** `frn`、`form499ID`、または `bdcProviderID` の完全一致で検索し、同一エンティティに紐づく識別子、最新属性、公式クラスター、および導出された `primary_frn` を返します。
- **公式関係と推定関係の厳格な分離：** FCC Form 499 および BDC 由来の公式な同一エンティティ関係と、名称照合や SEC Exhibit 21 による推定リンク（`inferred_links`）を厳格に分離し、両者を混同しません。
- **時点指定スコープ（`asOf`）：** すべてのエッジおよび所属関係に対して半開有効区間（`valid_from` から `valid_to`）を評価し、過去の特定日に有効だった正確なファイラーグラフを再現します。
- **企業グループ集約（`familyRollup`）：** エンティティクラスターとは独立して持株・親会社・子会社・管理関係を検査し、各ソースの表示名と重複しないメンバー数を保持します。
- **ブランド付き FRN ユーティリティ（`toFRN`、`isFRN`、`pickPrimaryFRN`）：** 10 桁の FCC Registration Numbers を検証および先頭ゼロ埋めし、直近の Form 499 提出書類から主 FRN を選定します。
- **データベース構築 SDK（`@mailwoman/filer/sdk/*`）：** FCC Form 499 ファイラーレコード、BDC プロバイダー一覧、および SEC Exhibit 21 開示情報を、来歴追跡付きの封印された SQLite クロスウォーク `filer.db` へと取り込みます。

## データ帰属

ソースレコードは、Federal Communications Commission（Form 499 Filer Database および Broadband Data Collection Provider List）ならびに US Securities and Exchange Commission（EDGAR Exhibit 21）によって公開された米国政府の公的提出書類に基づいています。

## ライセンス

`AGPL-3.0-only OR LicenseRef-Commercial` のデュアルライセンスです。商用ライセンスでは AGPL のソースコード公開義務が免除されます。詳細は [mailwoman.post/license](https://mailwoman.post/license) をご覧ください。
