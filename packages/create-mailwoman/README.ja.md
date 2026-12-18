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

Node.js 24+ (`^24.22.3 || >=26.13.1`) が必要です。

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

`AGPL-3.0-only OR LicenseRef-Commercial` のデュアルライセンスで提供されます。商用ライセンスでは AGPL のソースコード公開義務が免除されます — 詳細は [mailwoman.post/license](https://mailwoman.post/license) をご覧ください。
