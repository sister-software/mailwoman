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

# @mailwoman/soil

米国内の任意の座標における USDA NRCS SSURGO 土壌土地利用能力分布を検索します。本パッケージは、複数成分の土壌構成、調査日、および明示的な欠損状態を保持する H3 インデックス付き SQLite リーダーと `soil.db` のビルドパイプラインを提供します。

## インストール

```sh
npm install @mailwoman/soil
```

Node.js `^24.22.3 || >=26.13.1` が必要です。

## クイックスタート

```ts
import { SoilCapabilityLookup } from "@mailwoman/soil"

using lookup = new SoilCapabilityLookup({
	databasePath: "/path/to/soil.db",
})

const reading = lookup.lookup(41.5868, -93.625)

if (reading.kind === "designated" && reading.distribution) {
	console.log(reading.distribution.topClass, reading.distribution.topClassShare, reading.distribution.classShares)
	console.log(reading.surveyArea?.areaSymbol, reading.surveyArea?.saverest, reading.surveyArea?.surveySourceDate)
}
```

## 主な機能

- **面積加重の土地利用能力分布:** ほとんどの SSURGO マップユニットには複数の土壌成分が含まれます。解像度 9 の各 H3 セルに `classShares`、`topClass`、`topClassShare`、`otherShare`、`mappedShare` を格納しているため、呼び出し側はセルのうちどの割合が最上位クラスに該当するかを常に確認できます。
- **5 つの明確な読み取り状態:** 耕作に不適と評価された土地（`classShares` のクラス `"8"`）を、`unratedShare`、`notRateableShare`（水域および岩盤）、`noDataShare`（`NOTCOM`/`NOTPUB`）、および調査対象外の `unknown` と区別します。
- **二重日付の調査来歴:** 調査区域ごとに、NRCS の年次テーブル更新日（`saverest`）と基礎となる現地調査日（`surveySourceDate`）、タイトル、および地図縮尺を記録します。
- **条件付き農地語彙の原文保持:** NRCS の農地分類文字列をそのまま保持し、`FarmlandScope`（`farmlandScope`）と併せて国基準の優良農地と州・地域指定を区別できるようにします。
- **明示的な製品制限:** SSURGO データは現地土壌試験の代替にはならないため、すべての読み取り結果の `reading.limits` に NRCS の計画用途限定に関する注意書きを含めます。

## データベースのビルド

[`mailwoman`](https://www.npmjs.com/package/mailwoman) CLI を使用して、USDA Soil Data Access に対して単一の調査区域または州全体のデータベースをビルドおよび検証します。

```sh
# Build and verify one county survey area
mailwoman gazetteer build soil --area IA153 --verify

# Build and verify an entire state
mailwoman gazetteer build soil --region IA --verify
```

## データ出典

土壌調査データは、米国農務省自然資源保全局（U.S. Department of Agriculture, Natural Resources Conservation Service：USDA NRCS SSURGO）が公開する公共情報です。ビルドされた各データベースは、同局が求めるクレジット表記を `layer_manifest.attribution` に保存します。

> U.S. Department of Agriculture, Natural Resources Conservation Service.

## ライセンス

`AGPL-3.0-only OR LicenseRef-Commercial` のデュアルライセンスで提供されます。商用ライセンスでは AGPL のソースコード公開義務が免除されます。詳細は [mailwoman.post/license](https://mailwoman.post/license) を参照してください。
