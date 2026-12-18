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
