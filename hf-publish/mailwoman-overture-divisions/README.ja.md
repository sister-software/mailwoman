---
license: odbl
tags:
  - gazetteer
  - overture-maps
  - openstreetmap
  - mailwoman
pretty_name: Mailwoman candidate gazetteer, Overture Divisions part
---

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

# Mailwoman 候補ガゼッティア: Overture Divisions パート

このデータセットは、Mailwoman 候補ガゼッティア（`candidate.db`）の Overture Divisions パートであり、[Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/) 第 4.6 条の要件に従い、単独で提供されています。

© OpenStreetMap contributors, Overture Maps Foundation。Overture の[帰属表示ページ](https://docs.overturemaps.org/attribution/)では、Divisions テーマに対して `License for theme: ODbL` と明記されています。

## `candidate.db` との関係

`candidate.db` は ODbL 1.0 第 4.5(a) 条における集合データベース（Collective Database）です。このパートはその内部に含まれる 1 つの独立したデータベースです。その他の行は Who's On First、GeoNames、および郵便番号データベースに由来し、それぞれの条件を維持します。公開される各ガゼッティアの `layer_manifest.attribution` には、このパートと本提供先のアドレスが記載されます。

このパートの外部にある行はいずれもこのパートに依存していないため、独立性が保たれます。ガゼッティアのビルド処理は各 Overture division を独立した行として書き込み、Who's On First のレコードに名称、Wikidata ID、または人口を追加することはありません。division が Who's On First の地名と一致した場合、ビルド処理はそのペアを `overture_wof_match` に記録します。division の親が Who's On First ID になることがあり、division の行はその参照を保持します。候補ビルドが division の行を読み取るのは、別の division の行を変更する場合のみです。

## 内容

ガゼッティアのバージョンごとに 1 つの確定済み SQLite データベース `candidate-overture-divisions-<version>.db` を収録しており、候補データベース自身のテーブル定義を備えています。

| テーブル             | 格納される行                                                                                                                     |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `candidate`          | `spr_id` が 8000000000000 から 8999999999999 の範囲にあるすべての名称行                                                          |
| `candidate_ancestor` | それらの地名の閉包行。行の親は Who's On First の ID と名称になる場合があり、その親 ID はコレクション内の別レコードを参照します。 |
| `candidate_interval` | それらの地名の区間ラベル                                                                                                         |
| `overture_wof_match` | 各 division が対応付けられた Who's On First レコードとその根拠（`country`、`wikidata`、`geonames`、または `name`）               |
| `country_codes`      | `candidate.country_id` のデコード先となる国コード                                                                                |
| `placetype_codes`    | `candidate.placetype_id` のデコード先となる地名種別                                                                              |
| `layer_manifest`     | このパートのライセンス、クレジット、ソース候補の MD5、Overture リリース、および行数                                              |

## 公開ファイル

| ファイル                                      | ガゼッティア版 | Overture リリース | 重複除去地名数 |                        サイズ | SHA-256                                                            |
| --------------------------------------------- | -------------- | ----------------- | -------------: | ----------------------------: | ------------------------------------------------------------------ |
| `candidate-overture-divisions-2026-12-01d.db` | `2026-12-01d`  | `2026-11-18.0`    |      1,023,252 | 482,066,432 bytes (459.7 MiB) | `3c70ad9014ea78ee02886aaff099be565c162f778dcc747da171859cb9a47435` |

`candidate-overture-divisions-2026-12-01d.db` の行数（ソース `candidate-global-2026-12-01d.db`、MD5 `8e7e51980aaf1509395f3924af2cf054`）: `candidate` 1,538,961、`candidate_ancestor` 5,813,064、`candidate_interval` 714,765、`overture_wof_match` 819,782、`country_codes` 255、`placetype_codes` 12。ファイルダイジェストおよびテーブル行数は `MANIFEST.json` にも同じ値が記載されています。

`mailwoman gazetteer build overture-part --candidate <candidate.db> --out <file> --release <overture release> --part-version <gazetteer version>` は、ビルド済みの候補データベースからこのファイルを生成します。

## ライセンス

このデータセット内のデータは Open Database License 1.0 の下でライセンスされています。このデータおよびこれから派生するあらゆるデータベースに本ライセンスを保持し、`© OpenStreetMap contributors, Overture Maps Foundation` とクレジット表記してください。
