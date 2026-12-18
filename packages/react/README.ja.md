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

# @mailwoman/react

すぐに組み込めるエクスプローラー、純粋なプレゼンテーショナルコンポーネント、およびヘッドレスフックを使って、React で住所パース、ジオコーディング、POI インテント解析 UI を構築できます。

どのコンポーネントも CSS を自動インポートしないため、ルートからのインポートはサーバーサイドレンダリング（SSR）や Node.js でも安全です。ニューラル WASM、SQLite、MapLibre のような重い依存関係はルートバンドルに含まれません。

## インストール

```sh
npm install @mailwoman/react react react-dom
```

## クイックスタート

### オフライン POI インテントエクスプローラー

`POIExplorer` は、ネットワーク呼び出しやモデル重みを一切使わず、完全にオフラインで自由記述の POI クエリを分類し、カテゴリやブランドを抽出して OverpassQL を生成します。

```tsx
import { POIExplorer } from "@mailwoman/react"

import "@mailwoman/react/styles.css"

export function POISearchPage() {
	return <POIExplorer defaultText="Chinese restaurants in London" />
}
```

`poi.db` からのライブ検索結果も併せて取得したい場合は、オプションの `runLiveSearch` コールバックを渡してください。

### 住所パース・位置解決エクスプローラー

`PipelineExplorer` は、注入された `PipelineRuntime` を通じて任意のパース・解決バックエンド（ホスト型の [`@mailwoman/api`](https://www.npmjs.com/package/@mailwoman/api) サーバー、ローカルエンドポイント、または [`@mailwoman/browser-runtime`](https://www.npmjs.com/package/@mailwoman/browser-runtime)）に接続できます。

```tsx
import { PipelineExplorer, type PipelineRuntime } from "@mailwoman/react"

import "@mailwoman/react/styles.css"

const runtime: PipelineRuntime = {
	ready: true,
	parseStageLabels: ["Parsing address", "Resolving place"],
	async runParse(input, { onStage }) {
		onStage(0)
		const response = await fetch("https://api.mailwoman.post/parse", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ address: input }),
		})
		const data = await response.json()
		onStage(1)
		return {
			input,
			nodes: data.tree.roots,
			candidates: [],
		}
	},
}

export function AddressParserPage() {
	return <PipelineExplorer runtime={runtime} defaultAddress="1600 Amphitheatre Parkway, Mountain View, CA 94043" />
}
```

## ヘッドレスフックと構成パーツ

エクスポートされているフックや純粋なコンポーネントから、独自の UI を直接組み立てられます。

- **フック:** `usePOISearch`、`useParsePipeline`、`useReleaseRuntime`。
- **コンポーネント:** `ComponentTable`、`ResolvedPlace`、`CandidatePicker`、`SubjectPanel`、`OverpassBlock`、`LiveResultsBlock`、`KindBadge`、`PresetChips`、`CopyButton`、`LoadingIndicator`。
- **マップコンポーネント:** MapLibre ベースのマップコンポーネントは `@mailwoman/react/map` からインポートします（オプションのピア依存関係 `maplibre-gl` と `react-map-gl` が必要）。これにより、住所パースのみを行うアプリに MapLibre が混入しません。

## スタイルとテーマ

アプリのルートで `@mailwoman/react/styles.css` を 1 回だけインポートしてください。スタイルシートは CSS カスタムプロパティで制御されるプレーンな `mw-` クラスを使用します（`@mailwoman/react/tokens.css` は自動でインポートされます）。

- ダークモードを有効にするには `<html>` に `data-theme="dark"` を設定してください。
- 同梱のタイポグラフィスケールを利用したい場合は、任意で `@mailwoman/react/fonts.css` をインポートしてください。

## ライセンス

`AGPL-3.0-only OR LicenseRef-Commercial` のデュアルライセンスです。商用ライセンスでは AGPL のソースコード公開義務が免除されます。詳細は [mailwoman.post/license](https://mailwoman.post/license) をご覧ください。
