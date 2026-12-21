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

# @mailwoman/resolver

解析済みの `AddressTree` スパンを実在する場所、座標、行政階層へ解決します。`@mailwoman/resolver` は特定のデータベースやトランスポートに依存することなく、候補ランキング、地理的整合性チェック、粒度順位付けを担当します。

## インストール

```sh
npm install @mailwoman/resolver
```

## クイックスタート

`createWOFResolver` を任意の `ResolverBackend` と組み合わせて使用します（Node 向けの [`@mailwoman/resolver-wof-sqlite`](https://www.npmjs.com/package/@mailwoman/resolver-wof-sqlite) やブラウザ向けの [`@mailwoman/resolver-wof-wasm`](https://www.npmjs.com/package/@mailwoman/resolver-wof-wasm) など）:

```ts
import { createWOFResolver } from "@mailwoman/resolver"
import { WOFCandidateTableLookup } from "@mailwoman/resolver-wof-sqlite"

using backend = new WOFCandidateTableLookup({ databasePath: "/path/to/candidate.db" })
const resolver = createWOFResolver(backend)

const resolved = await resolver.resolveTree(tree)
```

`resolveTree` は新しい `AddressTree` を返し、一致したノードには `lat`、`lon`、ソース接頭辞付きの `placeID`（`wof:85940195` など）、およびリゾルバーのメタデータが付与されます。一致しなかったスパンはそのまま残ります。

## バックエンド非依存の設計

`createWOFResolver` は `@mailwoman/core/resolver` の `ResolverBackend` を満たす任意のオブジェクトを受け取ります。ローカルガゼティアが利用できない場合は、`@mailwoman/resolver` の `RemoteResolver` を使って HTTP 経由でツリー解決を委譲できます。

すべてのバックエンドで次の 2 つの不変条件が成り立ちます:

- **欠損座標は欠損のままにします。** 座標未設定のガゼティアレコード（`0, 0`）は `lat` や `lon` を設定しないため、`node.lat != null` は常に実在する位置を示します。
- **未解決スパンは未解決のままにします。** リゾルバーは重心を捏造したり、検索に失敗した解析済みスパンを破棄したりしません。

## 整合性とランキング

スパンごとの独立した解決では、同名の地名間で地理的な不整合が生じます。リゾルバーはツリー全体のパスを実行して回答の整合性を保ちます:

| サブパス                                         | 役割                                                              |
| ------------------------------------------------ | ----------------------------------------------------------------- |
| `@mailwoman/resolver/resolve`                    | `createWOFResolver` によるトップダウンのツリー走査                |
| `@mailwoman/resolver/admin/winner`               | 採用する場所を選ぶ `adminLadderForNodes` と `resolvedSpecificity` |
| `@mailwoman/resolver/admin/containment`          | 行政包含関係による候補の分割                                      |
| `@mailwoman/resolver/postcode/country-coherence` | 推定された国と郵便番号形式の一致を検証                            |
| `@mailwoman/resolver/postcode/shape-coherence`   | 国の構文に照らして不自然な郵便番号スパンを除外                    |
| `@mailwoman/resolver/span-rescore`               | 解決済みの近傍ノードを曖昧なスパンの根拠として利用                |
| `@mailwoman/resolver/street/evidence`            | 通りレベルの一致を用いて市区町村をランキング                      |
| `@mailwoman/resolver/plausibility`               | 想定される国の外側にある解決済み座標を検出                        |
| `@mailwoman/resolver/remote-resolver`            | `RemoteResolver` HTTP クライアント                                |

郵便番号の粒度は各国の郵便制度に合わせて調整されます。ユニット粒度の郵便番号（英国のユニット郵便番号、オランダの PC6、カナダの都市部 LDU など）および細粒度のドイツ郵便番号は市区町村より上位に順位付けされ、より粗いエリア郵便番号は下位に置かれます。

## 関連パッケージ

- [`@mailwoman/resolver-wof-sqlite`](https://www.npmjs.com/package/@mailwoman/resolver-wof-sqlite) — Node.js 向け SQLite Who's On First バックエンド
- [`@mailwoman/resolver-wof-wasm`](https://www.npmjs.com/package/@mailwoman/resolver-wof-wasm) — WebAssembly と HTTP Range を使ったブラウザ向け Who's On First バックエンド
- [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core) — `AddressTree` および `ResolverBackend` 型
- [Mailwoman ドキュメント](https://mailwoman.post)

## ライセンス

`AGPL-3.0-only OR LicenseRef-Commercial` のデュアルライセンスです。商用ライセンスでは AGPL のソースコード公開義務が免除されます — 詳細は [mailwoman.post/license](https://mailwoman.post/license) をご覧ください。
