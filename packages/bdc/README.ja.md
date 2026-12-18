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

# @mailwoman/bdc

FCC Broadband Data Collection (BDC) の提供可否届出データを国勢調査ブロックまたは H3 セル単位で検索し、プロバイダの速度帯を確認したうえで、届出レコードと物理的な通信インフラの根拠を組み合わせて評価します。

## インストール

```sh
npm install @mailwoman/bdc
```

Node.js `^24.22.3 || >=26.13.1` が必要です。

## クイックスタート

```ts
import { BroadbandTechnologyCode, filingLandscape, pluckBroadbandTechnologyCategoryFromCode } from "@mailwoman/bdc"
import { DatabaseClient } from "@mailwoman/sqlite/client"

using db = new DatabaseClient("/path/to/bdc.db", { readOnly: true })

const landscape = await filingLandscape(db, {
	geoids: ["360470504012000"],
})

console.log(landscape.vintage, landscape.surveyed_block_count, landscape.filings)
console.log(pluckBroadbandTechnologyCategoryFromCode(BroadbandTechnologyCode.OpticalCarrierFiber)) // "FIBER"
```

## 機能

- **ブロック届出サマリー（`filingLandscape`、`geoidCellResolver`）：** 技術コードおよび下り速度区分（`under-25`、`25-100`、`100-1000`、`gigabit`）ごとに重複のないプロバイダのブロック数を集計し、調査済みブロックと未調査地域を明確に区別します。
- **ブロードバンド申告の裏付け検証（`plausibilityCheck`、`nearestInfrastructure`）：** BDC 届出サマリーと最寄りの k 件の通信インフラ POI（`telecom_exchange`、`telecom_cabinet`、`data_center`、`tower_comms`）を組み合わせ、調査データが利用できない場合は棄権結果を返します。
- **Dossier 連携（`bdcLayerReadings`、`bdcTechnologyLayer`）：** ブロック単位のケーブルおよび光ファイバ届出を [`@mailwoman/dossier`](https://www.npmjs.com/package/@mailwoman/dossier) 向けの日付付きレイヤー読み取り値に変換します。
- **型付き FCC 技術定義：** DSL、ケーブル、光ファイバ、固定無線、衛星の各コードを網羅する `BroadbandTechnologyCode`、`BroadbandTechnologyCategory` およびカテゴリ参照ヘルパーをエクスポートします。
- **データベースビルダー SDK（`@mailwoman/bdc/sdk/*`）：** FCC の提供可否 CSV を取得・解析・取り込み、15 桁の国勢調査ブロック GEOID と H3 セルでインデックス化された読み取り専用の `bdc.db` SQLite レイヤーを構築します。

## CostQuest Fabric との境界

FCC BDC Fabric（Broadband Serviceable Location の `location_id` 値を建物ポイントおよび区画に対応付けるデータ）は CostQuest Associates によりライセンスされています。このパッケージは Fabric のデータを取り込み、配布、または派生させることは一切ありません。保存される各 `location_id` は不透明な結合キーとして保持され、Fabric のライセンスを保有する利用者が自身のコピーと結合できるようになっている一方、組み込みの空間インデックスはすべて国勢調査ブロックおよび H3 粒度で動作します。

## データ帰属表示

公開されている FCC Broadband Data Collection の提供可否届出データは、アメリカ合衆国政府（Federal Communications Commission）の著作物です。

## ライセンス

`AGPL-3.0-only OR LicenseRef-Commercial` のデュアルライセンスです。商用ライセンスでは AGPL のソースコード公開義務が免除されます — 詳細は [mailwoman.post/license](https://mailwoman.post/license) をご覧ください。
