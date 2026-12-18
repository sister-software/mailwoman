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

# @mailwoman/core

住所パーサー [Mailwoman](https://mailwoman.post) のランタイム基盤です。段階的なパイプラインコーディネーター、BIO からツリーへのデコーダー、シリアライザー、トークン化プリミティブ、およびデータルートパス解決を提供します。

ほとんどのアプリケーションでは、トップレベルパッケージの [`mailwoman`](https://www.npmjs.com/package/mailwoman) を直接インストールします。カスタムの解析パイプラインを組み立てたり、デコード済みの `AddressTree` 値を中心にツールを構築したりする場合に `@mailwoman/core` を使用してください。

## インストール

```sh
npm install @mailwoman/core
```

## クイックスタート

ラベル付き BIO トークンを構造化された `AddressTree` にデコードし、JSON にシリアライズします。

```ts
import { buildAddressTree, decodeAsJSON } from "@mailwoman/core/decoder"

const tree = buildAddressTree("1600 Amphitheatre Pkwy, Mountain View, CA 94043", [
	{ piece: "1600", label: "B-house_number", start: 0, end: 4, confidence: 0.99 },
	{ piece: "Amphitheatre", label: "B-street", start: 5, end: 17, confidence: 0.98 },
	{ piece: "Pkwy", label: "I-street", start: 18, end: 22, confidence: 0.97 },
	{ piece: "Mountain", label: "B-locality", start: 24, end: 32, confidence: 0.99 },
	{ piece: "View", label: "I-locality", start: 33, end: 37, confidence: 0.99 },
	{ piece: "CA", label: "B-region", start: 39, end: 41, confidence: 0.99 },
	{ piece: "94043", label: "B-postcode", start: 42, end: 47, confidence: 0.99 },
])

console.log(decodeAsJSON(tree))
```

`runPipeline` を使用して独自のランタイムステージを構成します。

```ts
import { runPipeline } from "@mailwoman/core/pipeline"
import { normalize } from "@mailwoman/normalize"

const result = await runPipeline("1600 Amphitheatre Pkwy, Mountain View, CA 94043", {
	normalize,
})

console.log(result.normalized.normalized, result.timing)
```

## サブパスエクスポート

| サブパス                       | 用途                                                                                                    |
| ------------------------------ | ------------------------------------------------------------------------------------------------------- |
| `@mailwoman/core/pipeline`     | `runPipeline`、ステージランナー、`RequestContext`、障害追跡、およびパイプライン型                       |
| `@mailwoman/core/decoder`      | `buildAddressTree`、`decodeAsJSON`、`decodeAsTuples`、`decodeAsXML`、`createCalibrator`、`validateTree` |
| `@mailwoman/core/tokenization` | `Span`、`Graph`、`TextFragment`、およびスパン正規化ヘルパー                                             |
| `@mailwoman/core/resolver`     | `ResolverBackend`、`ResolveOpts`、`ResolvedPlace`、および場所 ID コーデック                             |
| `@mailwoman/core/data-root`    | データ、キャッシュ、一時ルート用の環境対応パスビルダー                                                  |
| `@mailwoman/core/layers`       | 空間レイヤーマニフェストのスキーマと来歴ヘルパー                                                        |
| `@mailwoman/core/types`        | `Classification`、`ClassificationsMatchMap`、および共有マッピング型                                     |

## データルート

`@mailwoman/core/data-root` はビルド、キャッシュ、スナップショットを分離するため、データを 4 つのルートに分けます。

| 種別               | 環境変数               | 役割                                                                    |
| ------------------ | ---------------------- | ----------------------------------------------------------------------- |
| 一時領域           | `MAILWOMAN_TEMP_ROOT`  | 一時的なビルド用ステージングファイル                                    |
| 最新ソース         | `MAILWOMAN_CACHE_ROOT` | 再取得可能なアップストリームソースとダウンロードキャッシュ              |
| スナップショット元 | `MAILWOMAN_DATA_ROOT`  | `snapshots/` 配下の日付付き読み取り専用アップストリームスナップショット |
| ビルド成果物       | `MAILWOMAN_DATA_ROOT`  | 再現可能なガゼティア、住所、コーパス成果物                              |

## 関連パッケージ

- [`mailwoman`](https://www.npmjs.com/package/mailwoman) — フル機能の CLI および高レベルパーサー API
- [`@mailwoman/normalize`](https://www.npmjs.com/package/@mailwoman/normalize) — 決定論的な入力正規化
- [`@mailwoman/neural`](https://www.npmjs.com/package/@mailwoman/neural) — Node、ブラウザ、Workers 向けのニューラル分類器ランタイム
- [Mailwoman ドキュメント](https://mailwoman.post)

## ライセンス

`AGPL-3.0-only OR LicenseRef-Commercial` のデュアルライセンスです。商用ライセンスでは AGPL のソースコード公開義務が免除されます — 詳細は [mailwoman.post/license](https://mailwoman.post/license) をご覧ください。
