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

# @mailwoman/coastal

選択した管理シナリオ、期間、気候変動裕度の下で、イングランドの Environment Agency による National Coastal Erosion Risk Mapping (NCERM) を任意の座標で検索します。このパッケージは、高速な H3 インデックス付き SQLite リーダーと `coastal-england.db` のビルドパイプラインを提供します。

## インストール

```sh
npm install @mailwoman/coastal
```

Node.js `^24.22.3 || >=26.13.1` が必要です。

## クイックスタート

```ts
import { CoastalErosionLookup, DEFAULT_NCERM_SCENARIO } from "@mailwoman/coastal"

using lookup = new CoastalErosionLookup({
	databasePath: "/path/to/coastal-england.db",
})

const reading = lookup.lookup(50.7433, 0.2003, DEFAULT_NCERM_SCENARIO)

if (reading.kind === "designated") {
	for (const zone of reading.designations) {
		console.log(zone.distanceM, zone.defenceType, zone.policy)
	}
}

const instability = lookup.groundInstabilityAt(50.7433, 0.2003)
```

## 読み取り結果とシナリオ

すべての検索にはシナリオキーが必要であり、`designated` または `unknown` のいずれかを返します。未定義のシナリオキーはエラーを送出するため、タイプミスが空の結果として誤認されることはありません。

| 種別         | 意味                                                                                             |
| ------------ | ------------------------------------------------------------------------------------------------ |
| `designated` | 指定されたシナリオにおける当局の浸食ポリゴンが 1 つ以上、その座標を含んでいます。                |
| `unknown`    | そのシナリオの浸食ポリゴンはその地点を含んでいません。この結果が安全を保証することはありません。 |

NCERM はマッピング対象範囲のフットプリントを公開していないため、このレイヤーには `designated_absence` の読み取り結果が存在しません。いずれのポリゴンにも含まれない座標は、内陸部または未マッピングの海岸線にある可能性があります。

12 種類のシナリオは 3 つの軸から構成され、`NCERM_` 接頭辞を除いたキーで指定します（例：`NFI_2055_0CC` や `SMP_2105_95CC`、`DEFAULT_NCERM_SCENARIO` は `NFI_2055_0CC` に設定されています）。

| 軸           | 値                                                                                    |
| ------------ | ------------------------------------------------------------------------------------- |
| 管理シナリオ | `NFI`（将来的な介入なし）または `SMP`（Shoreline Management Plans を実施した場合）    |
| 期間         | `2055`（中期）または `2105`（長期）                                                   |
| 気候変動裕度 | `0CC`（現在）、`70CC`（UKCP18 RCP8.5 70 パーセンタイル）、`95CC`（95 パーセンタイル） |

地盤不安定ポリゴンは別のハザードを表し、独立したテーブルに格納されており、`groundInstabilityAt(latitude, longitude)` を通じてのみ参照できます。

## データベースのビルド

OSGB36 から WGS84 への再投影をメートル単位の精度に保つため、英国の OSTN15 測地基準グリッドを一度インストールしたうえで、[`mailwoman`](https://www.npmjs.com/package/mailwoman) CLI を使って Environment Agency の OGC API Features サービスに対してビルドおよび検証を行います。

```sh
projsync --area-of-use "United Kingdom"
mailwoman gazetteer build coastal --verify
```

## データ帰属表示

イングランドの NCERM データは Open Government Licence v3.0 の下で公開されています。`coastal-england.db` の結果を再配布または公開表示する際は、必ず以下のクレジットを含めてください。

> © Environment Agency copyright and/or database right 2025. All rights reserved.

Environment Agency は、NCERM データが個別の物件に関する詳細を提供できず、洪水に関するいかなる見解も示さないことを明記しています。すべての読み取り結果には、当局による製品上の制約事項が `reading.limits` として含まれます。

## ライセンス

`AGPL-3.0-only OR LicenseRef-Commercial` のデュアルライセンスです。商用ライセンスでは AGPL のソースコード公開義務が免除されます — 詳細は [mailwoman.post/license](https://mailwoman.post/license) をご覧ください。
