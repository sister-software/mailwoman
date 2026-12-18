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

# @mailwoman/map-tui

ターミナル上でベクターマップを探索するツール兼ライブラリです。ローカルまたはリモートの [PMTiles](https://protomaps.com/) アーカイブから、点字の `MapFrame` グリッドをプログラムで描画することもできます。

`@mailwoman/map-tui` は Mapbox Vector Tiles をデコードし、表示可能なベースマップレイヤーをスタイリングし、`stdout` へ直接出力せずに純粋な文字グリッドのフレームを生成します。対話型ターミナルブラウザをそのまま利用することも、Ink やカスタム TUI にフレームを組み込むこともできます。

## クイックスタート

ローカルの `.pmtiles` ファイルまたは `https://` アーカイブを指定して対話型ターミナルマップブラウザを起動します。

```sh
npx @mailwoman/map-tui --tiles planet.pmtiles --lat 45.5034 --lon -122.6023 --zoom 12
```

ライブラリとしてインストールする場合：

```sh
npm install @mailwoman/map-tui
```

Node.js 24 以上（`^24.22.3 || >=26.13.1`）が必要です。

## プログラムからの利用

`TileSource.open` でローカルまたはリモートの PMTiles アーカイブを開き、`MapRenderer` でビューポートを描画し、返された `MapFrame` を ANSI 行に変換します（または `chars` および `colors` バッファを直接読み取ります）。

```ts
import { frameToANSILines, MapRenderer, TileSource } from "@mailwoman/map-tui"

await using source = await TileSource.open("planet.pmtiles")
const renderer = new MapRenderer(source)

const frame = await renderer.renderFrame(
	{
		centerLon: -122.6023,
		centerLat: 45.5034,
		zoom: 12,
		columns: 80,
		rows: 24,
	},
	{
		markers: [{ lon: -122.6023, lat: 45.5034, char: "●" }],
	}
)

for (const line of frameToANSILines(frame)) {
	console.log(line)
}
```

## 対話型ブラウザの操作

CLI は代替スクリーン上で開くためターミナルのスクロール履歴を保持し、終了時にターミナル状態を復元します。

### キーボード

| キー                 | 操作                            |
| -------------------- | ------------------------------- |
| `←` `↑` `↓` `→`      | ビューポートの 1/8 だけパン移動 |
| `h` `j` `k` `l`      | パン移動（Vim キーバインド）    |
| `+` `=` `a`          | 1 レベル拡大                    |
| `-` `_` `z`          | 1 レベル縮小                    |
| `q`, `Esc`, `Ctrl+C` | 終了                            |

### マウス

マウスイベントを報告するターミナルでは、ホイールスクロールでポインタ位置に向けてズーム、ドラッグでパン移動、クリックで対象セルをビューポート中央に配置できます。

### CLI フラグ

| フラグ                | 目的                                                                      |
| --------------------- | ------------------------------------------------------------------------- |
| `--tiles <path\|url>` | ローカル `.pmtiles` パスまたは `https://` URL（既定: `$MAILWOMAN_TILES`） |
| `--lat <deg>`         | 初期中心緯度（既定 `0`）                                                  |
| `--lon <deg>`         | 初期中心経度（既定 `0`）                                                  |
| `--zoom <level>`      | 初期ズームレベル、`0`–`24`（既定 `2`）                                    |
| `--help`, `-h`        | フラグとキーバインドを表示                                                |
| `--version`, `-v`     | パッケージバージョンを表示                                                |

## タイルアーカイブ

本パッケージには地図タイルが同梱されていないため、カバレッジやホスティングを自由に管理できます。[protomaps.com/downloads](https://protomaps.com/downloads) から日次の全世界または地域別ビルドをダウンロードできます。[protomaps-basemap](https://github.com/protomaps/basemaps) のレイヤースキーマ（`earth`、`water`、`roads`、`boundaries`、`places` など）に準拠した任意のアーカイブを自動的に描画します。

## ライセンス

`AGPL-3.0-only OR LicenseRef-Commercial` のデュアルライセンスで提供されます。商用ライセンスでは AGPL のソースコード公開義務が免除されます — 詳細は [mailwoman.post/license](https://mailwoman.post/license) を参照してください。
