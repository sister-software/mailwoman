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

# @mailwoman/gazetteer

Who's On First (WOF) レコードの読み込み、地名種別の詳細度比較、複数分岐を持つ行政階層の走査、および Mailwoman のジオコーダーを支える地理レイヤーの構築を行います。

実行時の SQLite 地名クエリについては [`@mailwoman/resolver-wof-sqlite`](https://www.npmjs.com/package/@mailwoman/resolver-wof-sqlite) を参照してください。住所スパンの解決については [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver) を参照してください。

## インストール

```sh
npm install @mailwoman/gazetteer
```

Node.js `^24.22.3 || >=26.13.1` が必要です。

## クイックスタート

### 地名種別を比較する

```ts
import {
	isAtLeastAsSpecific,
	isStrictlyFiner,
	placetypeSpecificity,
} from "@mailwoman/gazetteer/whosonfirst/placetypes/specificity"

isStrictlyFiner("locality", "region") // true
isAtLeastAsSpecific("locality", "locality") // true
placetypeSpecificity("custom") // null
```

詳細度ランクが高いほど、より細かい地理単位を表します。どちらかの地名種別が未登録の場合、両方の比較ヘルパーは `null` を返します。

### ローカルの WOF レコードを読み込む

```ts
import { readWOFFeature, resolveWOFDataDir } from "@mailwoman/gazetteer/whosonfirst/extract-repo"

const dataDir = await resolveWOFDataDir("/data/wof-repos", "admin", "US")

if (dataDir === null) {
	throw new Error("The US administrative repository is missing")
}

const feature = await readWOFFeature(85977539, [dataDir])

if (feature !== null) {
	console.log(feature.properties["wof:name"], feature.properties["wof:placetype"])
}
```

`pluckPlacetypeSpec` および主要なレコード型（`WOFFeature`、`WOFProperties`、`ParsedWOFPlacetype`）は、パッケージルートと `@mailwoman/gazetteer/whosonfirst/placetypes/admin` の両方からエクスポートされています。

### 複数分岐の階層を走査する

```ts
import { agreedHierarchyAncestors, hierarchyAncestorsInAnyBranch } from "@mailwoman/gazetteer/whosonfirst/hierarchy"

const branches = [
	{ country_id: 1, region_id: 2, county_id: 3, locality_id: 5 },
	{ country_id: 1, region_id: 2, county_id: 4, locality_id: 5 },
]

agreedHierarchyAncestors(5, branches) // [2, 1]
hierarchyAncestorsInAnyBranch(5, branches) // Map { 1 => "country", 2 => "region", 3 => "county", 4 => "county" }
```

## 地名辞典データベースの構築

`@mailwoman/gazetteer/tools/*` 配下のビルドパイプラインは [`mailwoman`](https://www.npmjs.com/package/mailwoman) CLI から利用できます：

| コマンド                              | 用途                                                                                                 |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `mailwoman gazetteer inspect sync`    | 設定されたルート配下に Who's On First データリポジトリをクローンまたは更新します。                   |
| `mailwoman gazetteer build admin`     | WOF、Overture、GeoNames の行政データを取り込み、拡充・インデックス化・検証します。                   |
| `mailwoman gazetteer build candidate` | 行政レイヤーおよび補助レイヤーから候補データベースを構築します。                                     |
| `mailwoman gazetteer build fts`       | SQLite 全文検索インデックスを構築します。                                                            |
| `mailwoman gazetteer build fst`       | コンパクトな FST v7 有限状態名称インデックス（フル形式およびデコーダー専用スリム形式）を構築します。 |
| `mailwoman gazetteer verify`          | 構築済みの地名辞典データベースをマニフェストおよび構造チェックで検証します。                         |

構築したデータベースの保存先を指定するには `MAILWOMAN_DATA_ROOT` を設定してください。

## データの帰属表示

このパッケージにはコードのみが含まれます。構築された地名辞典データベースは Who's On First、GeoNames、Overture Maps などの上流オープンデータセットを組み合わせており、それぞれのライセンスおよび帰属表示要件は各データベースの `layer_manifest` に記録されています。

## 関連パッケージ

- [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver) は解析済みの住所スパンを地名辞典の候補と照合して解決します。
- [`@mailwoman/resolver-wof-sqlite`](https://www.npmjs.com/package/@mailwoman/resolver-wof-sqlite) は Node.js で SQLite 地名データベースにクエリを実行します。
- [`@mailwoman/resolver-wof-wasm`](https://www.npmjs.com/package/@mailwoman/resolver-wof-wasm) はブラウザー向け SQLite バックエンドを提供します。
- [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex) は国別参照データと住所表記規約を提供します。

## ライセンス

`AGPL-3.0-only OR LicenseRef-Commercial` のデュアルライセンスで提供されています。商用ライセンスでは AGPL のソースコード公開義務が免除されます — 詳細は [mailwoman.post/license](https://mailwoman.post/license) を参照してください。
