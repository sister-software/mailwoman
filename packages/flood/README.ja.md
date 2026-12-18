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

# @mailwoman/flood

イングランドにおける Environment Agency の Flood Map for Planning の指定区分を建物単位の精度で照会します。このパッケージは、簡略化されていない公式ポリゴン上の高速な H3 インデックス付き SQLite リーダーと、`flood.db` のビルドパイプラインを提供します。

## インストール

```sh
npm install @mailwoman/flood
```

Node.js `^24.22.3 || >=26.13.1` が必要です。

## クイックスタート

```ts
import { FloodZoneLookup } from "@mailwoman/flood"

using lookup = new FloodZoneLookup({
	databasePath: "/path/to/flood.db",
})

const reading = lookup.lookup(51.5007, -0.1246)
console.log(reading.kind, reading.zoneCode, reading.definition?.label)
```

## 照会結果

リーダーは、指定区域・非指定区域・未マッピング地域を厳密に区別します。

| 種別                 | 意味                                                                                                    |
| -------------------- | ------------------------------------------------------------------------------------------------------- |
| `designated`         | Environment Agency がこの座標に `FZ2` または `FZ3` を指定しており、簡略化されていないリングで検証済み。 |
| `designated_absence` | 座標はイングランドの収録範囲内にあり、`FZ2` および `FZ3` の外（Flood Zone 1）に位置する。               |
| `unknown`            | 座標はイングランドの収録範囲外（例：ウェールズ、スコットランド、北アイルランド）に位置する。            |

すべての照会結果は当局の地図上の区分を示すものであり、個別物件のリスク評価ではありません。Flood Zone 1 は地表水、地下水、下水道故障、または治水施設背後の残留リスクについて何ら言及しません。各結果には当局が明示した制約が `reading.limits` に含まれます。

## データベースのビルド

OSGB36 から WGS84 への再投影でメートル単位の精度を保つため英国の OSTN15 測地基準グリッドを一度インストールし、その後 [`mailwoman`](https://www.npmjs.com/package/mailwoman) CLI を使って Environment Agency の OGC API Features サービスに対してビルドおよび検証を行います。

```sh
projsync --area-of-use "United Kingdom"
mailwoman gazetteer build flood --verify
```

## データの帰属表示

Flood Map for Planning のデータおよび Office for National Statistics のイングランド境界は Open Government Licence v3.0 の下で公開されています。`flood.db` の結果を再配布または公開表示する場合は、以下の両方のクレジットを含める必要があります。

> © Environment Agency copyright and/or database right 2025. All rights reserved.

> Contains National Statistics data © Crown copyright and database right 2025. Contains OS data © Crown copyright and database right 2025.

## ライセンス

`AGPL-3.0-only OR LicenseRef-Commercial` のデュアルライセンスです。商用ライセンスにより AGPL のソースコード公開義務が免除されます — 詳細は [mailwoman.post/license](https://mailwoman.post/license) をご覧ください。
