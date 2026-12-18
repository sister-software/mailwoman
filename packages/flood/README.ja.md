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
