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

# @mailwoman/recognizer

自由テキスト内の構造化された地理フォーマットを認識する宣言的 WebAssembly 文法エンジンです。コンパイル済みオートマトンと型付きの検証済みペイロードを用いて、座標、グリッドコード、場所識別子、高速道路・路線番号、構造フィールド、クエリ意図を検出します。

アプリケーションに必要な文法ファミリーだけをインポートすることで、バンドルサイズを小さく保てます。初回呼び出しから設定不要で同期的に認識でき、Cloudflare Workers（`workerd`）では静的な `.wasm` インポートに自動解決されます。

## インストール

```sh
npm install @mailwoman/recognizer
```

## クイックスタート

```ts
import { createRecognizer } from "@mailwoman/recognizer"
import { coordinates } from "@mailwoman/recognizer/coordinates"
import { spatial } from "@mailwoman/recognizer/spatial"

const recognizer = createRecognizer([coordinates, spatial])
const { recognitions } = recognizer.recognize("37.7749, -122.4194")

for (const match of recognitions) {
	if (match.validation.status === "validated") {
		console.log(match.kind, match.validation.payload)
	}
}
```

## 文法ファミリー

各ファミリーはコンパイル済みオートマトンと TypeScript のペイロード型定義を備え、個別のサブパスエクスポートとして提供されます。

| サブパス                            | 認識対象                                                                                                     |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `@mailwoman/recognizer/coordinates` | 10 進座標ペア、DMS ペア、ラベル付きペア、`geo:` URI、地図座標セグメント                                      |
| `@mailwoman/recognizer/spatial`     | Open Location Codes（Plus Codes）、DIGIPIN、Japan Ouranos Spatial ID v1.2、GeoJSON オブジェクト              |
| `@mailwoman/recognizer/identifiers` | H3 セルインデックス、接頭辞付きジオハッシュ、Who's On First ID、Census GEOID、GNIS 参照                      |
| `@mailwoman/recognizer/route`       | 9 つの住所体系にわたる国別の高速道路・路線指定子                                                             |
| `@mailwoman/recognizer/structure`   | 文字クラス、スクリプト構成、トークンクラス、セグメント、地域略称                                             |
| `@mailwoman/recognizer/intent`      | 空間的な接続表現（`coffee near me`）、施設修飾子、高速道路出口、実現可能性意図（WASM 不要の純粋 TypeScript） |

## 初期化とトレース

- **設定不要のデフォルト動作:** `@mailwoman/recognizer` をインポートした時点では WebAssembly の処理は実行されません。最初の `recognize()` 呼び出し時に組み込みエンジンが同期的にインスタンス化されます。
- **明示的な事前読み込み（`init`）:** バイナリを非同期で事前読み込みしたい場合や、同期コンパイルが制限される環境で独自の `WebAssembly.Module` を渡したい場合は `await init()` を呼び出してください。
- **診断とプレフィックス確認:** `recognize()` に `{ trace: true }` を渡すとオートマトンの遷移ステップや検証却下理由を確認できます。部分一致の判定には `prefixStatus()` を呼び出します。

## 関連パッケージ

- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — 国際郵便番号の文法ファミリーと `computeQueryShape`
- [`@mailwoman/spatial`](https://www.npmjs.com/package/@mailwoman/spatial) — これらの認識結果をもとに構築された座標演算とグリッドデコーダー
- [Mailwoman ドキュメント](https://mailwoman.post)

## ライセンス

`AGPL-3.0-only OR LicenseRef-Commercial` のデュアルライセンスです。商用ライセンスでは AGPL のソースコード公開義務が免除されます。詳細は [mailwoman.post/license](https://mailwoman.post/license) をご覧ください。
