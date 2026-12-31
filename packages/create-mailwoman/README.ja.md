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

# create-mailwoman

空のディレクトリから 1 つのコマンドで動作する Mailwoman プロジェクトを構築できます。ブラウザ向け WASM 解析、Docker API、ドロップイン互換ジオコーダプロキシ、CRM 重複排除、プライベート BYOD 住所レイヤーを網羅する 5 つの本番対応スターターテンプレートから選択できます。

## クイックスタート

対話式ウィザードを実行します:

```sh
npm create mailwoman
```

またはフラグを指定して対話プロンプトなしでスキャフォールディングします:

```sh
npm create mailwoman my-app -- --template checkout-browser --yes
```

Node.js 24+ (`^24.24 || >=26.15.1`) が必要です。

## テンプレート

| テンプレート         | 含まれる内容                                                                                                                                                 |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `checkout-browser`   | [`@mailwoman/browser-runtime`](https://www.npmjs.com/package/@mailwoman/browser-runtime) による Vite + TypeScript の単一入力欄ブラウザ住所パーサー           |
| `api-docker`         | `ghcr.io/sister-software/mailwoman` 向けの Docker Compose スタック（読み取り専用データマウントおよびスモークテストスクリプト付き）                           |
| `drop-in-proxy`      | Nominatim、Photon、または libpostal 互換サーバー（シャドートラフィック差分比較スクリプト付き）                                                               |
| `warehouse-dedupe`   | `mailwoman` と `@mailwoman/match` を用いた CSV・JSONL 形式 CRM 住所の一括解析および Fellegi-Sunter 重複排除                                                  |
| `byod-address-layer` | プライベート SQLite 住所レイヤービルダー（`custom-address-points` および `os-addressbase`）、OGC API サーバー、オプションの `--with-os` Ordnance Survey 委譲 |

生成されたスターターファイルはデフォルトで `UNLICENSED` となるため、スキャフォールドのボイラープレートによってアプリケーションコードが AGPL の対象になることはありません。ランタイムの Mailwoman パッケージにはそれぞれのデュアルライセンスが適用されます。

## CLI フラグ

| フラグ                         | 説明                                                                              |
| ------------------------------ | --------------------------------------------------------------------------------- |
| `-t, --template <name>`        | スターターテンプレート名                                                          |
| `--adapter <name>`             | `drop-in-proxy` 用のプロキシアダプタ（`nominatim`, `photon`, `libpostal`, `all`） |
| `--with-os`                    | `byod-address-layer` にオプトインの Ordnance Survey Data Hub ヘルパーを含める     |
| `--pm <manager>`               | インストールに使用するパッケージマネージャ（`npm`, `yarn`, `pnpm`, `bun`）        |
| `--mailwoman-version <semver>` | 特定の Mailwoman パッケージバージョンを固定する                                   |
| `-y, --yes`                    | 対話プロンプトなしでデフォルト設定を受け入れる                                    |
| `--install` / `--no-install`   | 依存関係のインストールを実行またはスキップする                                    |
| `--force`                      | 空でないターゲットディレクトリへ書き込む                                          |
| `--list`                       | 利用可能なテンプレート一覧を表示して終了する                                      |
| `-v, --version`                | バージョンを表示して終了する                                                      |
| `-h, --help`                   | ヘルプを表示して終了する                                                          |

## 次のステップ

スキャフォールディング後、新しいプロジェクトディレクトリに移動し、テンプレートの起動コマンドを実行してください:

```sh
# checkout-browser
cd my-app && npm run dev

# api-docker
cd my-app && cp .env.example .env && node scripts/pull-data.mjs && docker compose up -d

# drop-in-proxy
cd my-app && npm run start:libpostal

# warehouse-dedupe
cd my-app && npm run dedupe

# byod-address-layer
cd my-app && npm run build:custom:dry
```

## ライセンス

`MIT` ライセンスで提供されます（[`LICENSE`](./LICENSE) を参照）。生成されたスターターがインストールする Mailwoman ランタイムパッケージは `AGPL-3.0-only OR LicenseRef-Commercial` のデュアルライセンスを維持します — 詳細は [mailwoman.post/license](https://mailwoman.post/license) をご覧ください。
