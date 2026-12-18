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

# @mailwoman/osm

Geofabrik の `.osm.pbf` 抽出ファイルから、国別の OpenStreetMap 建物単位アドレスポイントデータベースをローカルに構築し照会します。このパッケージはコードのみを含み、OpenStreetMap のデータバイトは一切同梱しません。

## インストール

```sh
npm install mailwoman @mailwoman/osm
```

Node.js `^24.22.3 || >=26.13.1` が必要です。`.osm.pbf` 抽出ファイルからデータベースを構築するには、`PATH` 上に GDAL（`ogr2ogr`）も必要です。

## クイックスタート

[`mailwoman`](https://www.npmjs.com/package/mailwoman) CLI を使って国別のローカルデータベースを構築および有効化します。

```sh
# Preview the Geofabrik extract, country outline, and output paths without writing
mailwoman data build osm-address-points --countries NZ --dry-run

# Download, build, validate, and activate the extract for New Zealand
mailwoman data build osm-address-points --countries NZ --activate

# Extract one country clipped from a regional Geofabrik file
mailwoman data build osm-address-points --countries DE --region europe/dach --activate
```

ローカルで構築した抽出データベースをプログラムから開くには `OSMRegionDatabaseProvider` を使用します。

```ts
import { OSMRegionDatabaseProvider } from "@mailwoman/osm"
import { PathBuilder } from "path-ts"

const dataRoot = new PathBuilder("/path/to/mailwoman-data")
using provider = await OSMRegionDatabaseProvider.create(dataRoot)

const { addressPoints } = provider.for("NZ")
```

## 主な機能

- **アドレスポイント優先の抽出：** 厳密な `addr:housenumber` ノード座標および建物ポリゴンの重心を書き込み、点在するポイントから番地範囲を合成することは一切ありません。
- **上限付き LRU ハンドルキャッシュ：** `OSMRegionDatabaseProvider` は最大 16 個のオープンな国別ハンドル（`maxOpenFiles`）をファイルあたり 8 MiB の SQLite ページキャッシュ（`cacheSizeKiB`）付きでキャッシュし、追い出されたハンドルを同期的に解放します。
- **ロケールに沿った街路正規化：** `AU`、`CA`、`DE`、`FR`、`GB`、`ID`、`NL`、`NZ`、`PK`、`PL`、`VN` に対応したロケール認識の街路名フォールディングをサポートします（`streetLocaleForOSMCountry`、`supportedOSMCountries`）。
- **国境輪郭によるクリッピング：** 地域単位の Geofabrik 抽出ファイルを ADM0 境界で切り抜き、隣国の国境付近の町が対象国のデータベースに混入するのを防ぎます。
- **ライセンスポリシー検証：** `OSMRegionDatabaseProvider.create` に `admit` コールバックを渡すか、`MAILWOMAN_DATA_POLICY=no-share-alike` を設定することで、起動時にシェアアライクなデータベースを拒否できます。

## OpenStreetMap ODbL の境界と帰属表示

OpenStreetMap のデータは [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/)（ODbL）の下で公開されています。

- **コードのみの npm パッケージ：** このパッケージには OpenStreetMap の抽出ファイル、データベース、フィクスチャは含まれていません。ODbL セクション 2.3(a) に基づき、データベースの構築または読み取りに使用するソフトウェアは引き続き Mailwoman のコードライセンスの下にあります。
- **ローカル派生データベース：** 構築される各データベースは、利用者がダウンロードした Geofabrik 抽出ファイルから利用者のマシン上で作成される OpenStreetMap 派生データベースです。Mailwoman は構築済みの OpenStreetMap データベースを公開せず、Mailwoman のコア地名録にも OpenStreetMap データは含まれていません。
- **帰属表示とシェアアライクの義務：** 構築した OpenStreetMap データベースまたはそれを基盤とする公開ジオコーディングサービスを公に利用する場合は、[openstreetmap.org/copyright](https://www.openstreetmap.org/copyright) へのリンクとともに `© OpenStreetMap contributors` を表示し、ODbL セクション 4.4 および 4.6 を履行してください。構築されたすべてのデータベースは `ODbL-1.0`、ソース URL、および SHA-256 ダイジェストを `layer_manifest` に記録します。詳細は [OpenStreetMap 帰属表示ガイド](https://mailwoman.post/resources/osm/attribution) をご覧ください。

## ライセンス

`AGPL-3.0-only OR LicenseRef-Commercial` のデュアルライセンスです。商用ライセンスにより AGPL のソースコード公開義務が免除されます — 詳細は [mailwoman.post/license](https://mailwoman.post/license) をご覧ください。
