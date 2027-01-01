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

# @mailwoman/logger

Node.js、ブラウザ、Cloudflare Workers、および [Ink](https://github.com/vadimdemedes/ink) ターミナル UI 向けのユニバーサル構造化ロガー。

`@mailwoman/logger` は、フルスタック TypeScript プロジェクトや CLI で頻発する 3 つの課題を解決します。

- **パイプや `--json` のために `stdout` を汚さない：** Node 環境での診断行はすべて `stderr`（`fd 2`）に出力されるため、CLI コマンドを `jq` にパイプしても予期しないログ出力で壊れることがありません。
- **ブラウザや Workers で Node や Pino のオーバーヘッドがゼロ：** `package.json` のエクスポート条件により、`browser` および `workerd` ビルドは Node 組み込みモジュールも `pino` インポートも含まない軽量なコンソールランタイムへ直接解決されます。
- **Ink アプリでカーソルの乱れが発生しない：** `@mailwoman/logger/ink` トランスポートは構造化 Pino JSON レコード（または直接のロガー呼び出し）を有界のサブスクライバーストアにバッファリングするため、React コンポーネントが `stderr` と競合せずに Ink レイアウト内でログを描画できます。

## インストール

```sh
npm install @mailwoman/logger
```

`pino` はオプションの peer dependency です。Node サービスで `createPinoLogger` から改行区切り JSON 出力を得たい場合にインストールしてください。未インストールの場合、`createPinoLogger` は自動的に組み込みの `stderr` ロガーへフォールバックします。

```sh
npm install @mailwoman/logger pino
```

## エクスポート条件

| エントリーポイント / 条件            | 実行時の動作                                                                                    |
| ------------------------------------ | ----------------------------------------------------------------------------------------------- |
| `@mailwoman/logger` (`node`/default) | `MAILWOMAN_LOG_LEVEL` を読み込み、`stderr` へ出力。オプションの `pino` バックエンドに対応。     |
| `@mailwoman/logger` (`browser`)      | Node 組み込みモジュールなし、`pino` インポートなし、レベルフィルタ付き `console` バックエンド。 |
| `@mailwoman/logger` (`workerd`)      | Cloudflare Workers およびエッジランタイム向けの同一軽量ランタイム。                             |
| `@mailwoman/logger/ink`              | 有界サブスクライバーシンク（`createInkLogSink`）、Pino ストリームブリッジ、Ink ロガー。         |

## 使い方

### ライブラリと CLI の診断ログ

`createLogger` は、既定のしきい値に `MAILWOMAN_LOG_LEVEL`（未設定時は `warn`）を使用する同期 `stderr` ロガーを返します。

```ts
import { createLogger } from "@mailwoman/logger"

const log = createLogger({ name: "resolver" })

log.debug("opened local places database")
log.warn("falling back to bundled catalog")
```

実行時に `MAILWOMAN_LOG_LEVEL`（`trace`、`debug`、`info`、`warn`、`error`、`fatal`）を設定すると、コードを変更せずに低い重要度のログを確認できます。

```sh
MAILWOMAN_LOG_LEVEL=debug mailwoman serve
```

### Node での構造化 Pino JSON ロギング

`createPinoLogger` は `pino` がインストールされていればそれを読み込み、既定では `stderr`（`fd 2`）へ、または任意のカスタム書き込み可能 `stream` へ改行区切り JSON を出力します。

```ts
import { createPinoLogger } from "@mailwoman/logger"

const log = await createPinoLogger({ name: "api", level: "info" })

log.info({ port: 9895, workers: 4 }, "HTTP server listening")
```

### カーソル乱れのない Ink ターミナル UI

ログを `InkLogSink` に流し、React の effect 内で購読することで、すべてのターミナル書き込みを Ink に管理させます。

直接の同期ロガー：

```tsx
import { createInkLogger, createInkLogSink, type InkLogRecord } from "@mailwoman/logger/ink"
import { Box, Text } from "ink"
import { useEffect, useState } from "react"

const sink = createInkLogSink({ maxEntries: 50 })
const log = createInkLogger(sink, { name: "serve", level: "info" })

export function LogPanel() {
	const [records, setRecords] = useState<readonly InkLogRecord[]>(() => sink.snapshot())

	useEffect(() => sink.subscribe(() => setRecords(sink.snapshot())), [])

	return (
		<Box flexDirection="column">
			{records.map((entry) => (
				<Text key={entry.id} color={entry.level === "error" ? "red" : entry.level === "warn" ? "yellow" : "gray"}>
					[{entry.level}] {entry.msg}
				</Text>
			))}
		</Box>
	)
}
```

または `createInkLogStream` を使って Pino ロガーを同じシンクへ直接パイプできます。

```ts
import { createPinoLogger } from "@mailwoman/logger"
import { createInkLogSink, createInkLogStream } from "@mailwoman/logger/ink"

const sink = createInkLogSink({ maxEntries: 200 })
const log = await createPinoLogger({
	name: "serve",
	level: "info",
	stream: createInkLogStream(sink),
})

log.info({ port: 9895 }, "HTTP server listening")
```

### 静音パスとユニットテスト

対話型プロンプトで内部クライアントのログを抑止するには `silentLogger()` を使用し、グローバルな `console` をスパイせずに出力ログレコードを検証するには `createCollectorLogger()` を使用します。

```ts
import { createCollectorLogger, silentLogger } from "@mailwoman/logger"

const quiet = silentLogger()
quiet.warn("discarded")

const { logger, entries } = createCollectorLogger()
logger.warn({ retries: 2 }, "retrying request")
// entries => [{ level: "warn", args: [{ retries: 2 }, "retrying request"] }]
```

## API 概要

| エクスポート            | エントリーポイント      | 目的                                                                                          |
| ----------------------- | ----------------------- | --------------------------------------------------------------------------------------------- |
| `createLogger`          | `@mailwoman/logger`     | `MAILWOMAN_LOG_LEVEL` に従う同期レベルフィルタ付き `stderr`/`console` ロガー。                |
| `createPinoLogger`      | `@mailwoman/logger`     | `pinoLight` への自動フォールバックを備えた Node 向け非同期 Pino JSON ロガー。                 |
| `ConsoleLogger`         | `@mailwoman/logger`     | `.prefix(label)` によるスコープ分割を備えた共有プレフィックス付き `console`/`stderr` ロガー。 |
| `pinoLight`             | `@mailwoman/logger`     | Pino の重要度レベル（`10`–`60`）に一致する軽量レベルフィルタ付きロガー。                      |
| `silentLogger`          | `@mailwoman/logger`     | 静音パスおよび `stdout` を専有するコマンド向けの no-op ロガー。                               |
| `createCollectorLogger` | `@mailwoman/logger`     | テスト用に `{ logger, entries }` を返すインメモリログコレクター。                             |
| `readLogLevel`          | `@mailwoman/logger`     | 安全なフォールバック付きで `MAILWOMAN_LOG_LEVEL` を読み込み検証します。                       |
| `createInkLogSink`      | `@mailwoman/logger/ink` | 有界の監視可能ストア（`push`、`subscribe`、`snapshot`、`clear`）。                            |
| `createInkLogStream`    | `@mailwoman/logger/ink` | Pino NDJSON 行を解析して `InkLogSink` に送る Node `Writable` ストリーム。                     |
| `createInkLogger`       | `@mailwoman/logger/ink` | 構造化レコードを `InkLogSink` に直接送る同期ロガー。                                          |
| `parsePinoLogLine`      | `@mailwoman/logger/ink` | 1 行の NDJSON Pino ログを `InkLogRecord` に解析します。                                       |

## ライセンス

`MIT` ライセンスの下で提供されます（[`LICENSE`](./LICENSE) を参照）。Mailwoman コアランタイムパッケージは引き続き `AGPL-3.0-only OR LicenseRef-Commercial` のデュアルライセンスです（[mailwoman.post/license](https://mailwoman.post/license) を参照）。
