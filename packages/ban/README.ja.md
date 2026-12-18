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

# @mailwoman/ban

フランス政府公式の Base Adresse Nationale (BAN) レジストリを用いて、フランス全土に建物レベルのアドレスポイント精度を追加します。このパッケージは、Mailwoman のジオコーダ向け SQLite 抽出リーダーと、政府公開の CSV ダンプから全国データベースを構築するストリーミング取り込み SDK を提供します。

## インストール

```sh
npm install @mailwoman/ban
```

Node.js `^24.22.3 || >=26.13.1` が必要です。

## クイックスタート

```ts
import { BANRegionDatabaseProvider } from "@mailwoman/ban"
import { PathBuilder } from "path-ts"

const dataRoot = new PathBuilder("/path/to/mailwoman-data")
using provider = await BANRegionDatabaseProvider.create(dataRoot)

const { addressPoints } = provider.for("FR")
```

起動時に `BANRegionDatabaseProvider.create(dataRoot)` を一度呼び出すことで、ディスク上の抽出ファイルを非同期に検出し、ジオコーディング時の `provider.for(country)` に同期的に応答できるようになります。

## カバレッジと機能

- **フランス全国を網羅：** 約 2,600 万件の公式 BAN レコードにより、フランス本土（`FR`）および 5 つの海外県（`GP`、`MQ`、`GF`、`RE`、`YT`）をカバーします。
- **建物レベルと通りレベル：** 番地の厳密な検索向けに `address-points-fr.db` を、通りのみのクエリ向けにオプションで `street-centroids-fr.db` を開きます。
- **ロケール一致の通りキー：** `banExtractCountryFor`、`streetLocaleForBANCountry`、`supportedBANCountries` をエクスポートし、ビルド時とクエリ時の正規化を一致させます。
- **CSV 取り込み SDK：** `@mailwoman/ban/sdk/*` は外部データベースツールを使わずにセミコロン区切りの `adresses-<dept>.csv` および `.csv.gz` ダンプを 1 行ずつストリーミング処理し、`lieu-dit` 名を保持したまま出力データベースを読み取り専用として確定します。

## BAN ソースファイルの取得

[`mailwoman`](https://www.npmjs.com/package/mailwoman) CLI を使って、県ごとの最新 CSV ダンプを取得します。

```sh
mailwoman corpus fetch ban
```

構築されたデータベースは Mailwoman のガゼティアと並んで `$MAILWOMAN_DATA_ROOT/db/ban/` に配置され、解決時にはコミュニティの OpenStreetMap 抽出データより優先されます。

## データ帰属表示

この npm パッケージはコードのみを配布し、BAN データ本体は含みません。BAN データはフランス政府（`adresse.data.gouv.fr`）により **Licence Ouverte / Open Licence 2.0 (Etalab)** の下で公開されており、継承義務なしに商用・非商用で再利用できます。BAN データベースから解決された結果を表示する際は、以下のクレジットを記載してください。

> © les contributeurs de la Base Adresse Nationale (adresse.data.gouv.fr)

## ライセンス

`AGPL-3.0-only OR LicenseRef-Commercial` のデュアルライセンスです。商用ライセンスでは AGPL のソースコード公開義務が免除されます — 詳細は [mailwoman.post/license](https://mailwoman.post/license) をご覧ください。
