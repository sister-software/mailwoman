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
