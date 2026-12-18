<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-1d40bc?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/logger

適用於 Node.js、瀏覽器、Cloudflare Workers 與 [Ink](https://github.com/vadimdemedes/ink) 終端機介面的通用結構化日誌記錄套件。

`@mailwoman/logger` 解決全端 TypeScript 專案與 CLI 中三個反覆出現的痛點：

- **保持 `stdout` 乾淨，相容管線與 `--json`：** Node 環境下的每一行診斷資訊都會寫入 `stderr`（`fd 2`），因此將 CLI 指令透過管線導向 `jq` 時，絕不會因多餘的日誌輸出而中斷。
- **在瀏覽器與 Workers 中零 Node 或 Pino 額外負擔：** `package.json` 的匯出條件會將 `browser` 與 `workerd` 建置直接解析為輕量級主控台執行環境，不含任何 Node 內建模組與 `pino` 匯入。
- **在 Ink 應用程式中不造成游標撕裂：** `@mailwoman/logger/ink` 傳輸層會將結構化的 Pino JSON 記錄（或直接的記錄器呼叫）緩衝在有界訂閱存放區中，讓 React 元件在 Ink 版面內繪製日誌，而不與 `stderr` 競爭。

## 安裝

```sh
npm install @mailwoman/logger
```

`pino` 是選用的對等相依套件（peer dependency）。若您希望在 Node 服務中由 `createPinoLogger` 輸出以換行分隔的 JSON，請安裝它。未安裝時，`createPinoLogger` 會自動退回至內建的 `stderr` 記錄器。

```sh
npm install @mailwoman/logger pino
```

## 匯出條件

| 進入點 / 條件                        | 執行期行為                                                           |
| ------------------------------------ | -------------------------------------------------------------------- |
| `@mailwoman/logger` (`node`/default) | 讀取 `MAILWOMAN_LOG_LEVEL`，寫入 `stderr`，支援選用的 `pino` 後端。  |
| `@mailwoman/logger` (`browser`)      | 無 Node 內建模組、無 `pino` 匯入，依層級篩選的 `console` 後端。      |
| `@mailwoman/logger` (`workerd`)      | 適用於 Cloudflare Workers 與邊緣執行環境的相同輕量級執行環境。       |
| `@mailwoman/logger/ink`              | 有界訂閱接收器（`createInkLogSink`）、Pino 串流橋接器與 Ink 記錄器。 |

## 使用方式

### 函式庫與 CLI 診斷日誌

`createLogger` 會傳回同步的 `stderr` 記錄器，其預設門檻為 `MAILWOMAN_LOG_LEVEL`（未設定時為 `warn`）：

```ts
import { createLogger } from "@mailwoman/logger"

const log = createLogger({ name: "resolver" })

log.debug("opened local places database")
log.warn("falling back to bundled catalog")
```

在執行期設定 `MAILWOMAN_LOG_LEVEL`（`trace`、`debug`、`info`、`warn`、`error`、`fatal`），即可在不修改程式碼的情況下檢視較低嚴重層級的日誌：

```sh
MAILWOMAN_LOG_LEVEL=debug mailwoman serve
```

### Node 下的結構化 Pino JSON 日誌

安裝 `pino` 後，`createPinoLogger` 會載入它，預設將換行分隔的 JSON 寫入 `stderr`（`fd 2`），或寫入任何自訂可寫入的 `stream`：

```ts
import { createPinoLogger } from "@mailwoman/logger"

const log = await createPinoLogger({ name: "api", level: "info" })

log.info({ port: 9895, workers: 4 }, "HTTP server listening")
```

### 不造成游標撕裂的 Ink 終端機介面

將日誌導向 `InkLogSink` 並在 React effect 中訂閱，使 Ink 掌控每一次終端機寫入。

直接同步記錄器：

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

或使用 `createInkLogStream` 將 Pino 記錄器直接串流導向相同的接收器：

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

### 靜默路徑與單元測試

使用 `silentLogger()` 在互動式提示中抑制內部用戶端日誌，使用 `createCollectorLogger()` 在不監控全域 `console` 的情況下驗證輸出的日誌記錄：

```ts
import { createCollectorLogger, silentLogger } from "@mailwoman/logger"

const quiet = silentLogger()
quiet.warn("discarded")

const { logger, entries } = createCollectorLogger()
logger.warn({ retries: 2 }, "retrying request")
// entries => [{ level: "warn", args: [{ retries: 2 }, "retrying request"] }]
```

## API 摘要

| 匯出項目                | 進入點                  | 用途                                                                  |
| ----------------------- | ----------------------- | --------------------------------------------------------------------- |
| `createLogger`          | `@mailwoman/logger`     | 依循 `MAILWOMAN_LOG_LEVEL` 的同步層級篩選 `stderr`/`console` 記錄器。 |
| `createPinoLogger`      | `@mailwoman/logger`     | Node 下的非同步 Pino JSON 記錄器，自動退回至 `pinoLight`。            |
| `ConsoleLogger`         | `@mailwoman/logger`     | 支援 `.prefix(label)` 範圍劃分的共用前綴 `console`/`stderr` 記錄器。  |
| `pinoLight`             | `@mailwoman/logger`     | 符合 Pino 嚴重層級（`10`–`60`）的輕量級層級篩選記錄器。               |
| `silentLogger`          | `@mailwoman/logger`     | 用於靜默路徑與獨占 `stdout` 之指令的無操作記錄器。                    |
| `createCollectorLogger` | `@mailwoman/logger`     | 供測試使用的記憶體內日誌收集器，傳回 `{ logger, entries }`。          |
| `readLogLevel`          | `@mailwoman/logger`     | 讀取並驗證 `MAILWOMAN_LOG_LEVEL`，附帶安全的預設退回值。              |
| `createInkLogSink`      | `@mailwoman/logger/ink` | 有界可觀察存放區（`push`、`subscribe`、`snapshot`、`clear`）。        |
| `createInkLogStream`    | `@mailwoman/logger/ink` | 將 Pino NDJSON 行解析寫入 `InkLogSink` 的 Node `Writable` 串流。      |
| `createInkLogger`       | `@mailwoman/logger/ink` | 將結構化記錄直接推送至 `InkLogSink` 的同步記錄器。                    |
| `parsePinoLogLine`      | `@mailwoman/logger/ink` | 將單行 NDJSON Pino 日誌解析為 `InkLogRecord`。                        |

## 授權條款

採 `AGPL-3.0-only OR LicenseRef-Commercial` 雙重授權。詳見 [https://mailwoman.post/license](https://mailwoman.post/license)。
