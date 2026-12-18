<p align="center">
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/logger/README.md"><img src="https://img.shields.io/badge/lang-English-1d40bc?style=flat-square" alt="English"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/logger/README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/logger/README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/logger/README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/logger/README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/logger/README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/logger/README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/logger/README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/logger/README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/logger/README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/logger/README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/logger

Universal structured logging for Node.js, browsers, Cloudflare Workers, and [Ink](https://github.com/vadimdemedes/ink) terminal UIs.

`@mailwoman/logger` solves three recurring headaches in full-stack TypeScript projects and CLIs:

- **Stdout stays clean for pipes and `--json`:** Every diagnostic line under Node writes to `stderr` (`fd 2`), so piping a CLI command into `jq` never breaks on stray log output.
- **Zero Node or Pino overhead in browsers and Workers:** `package.json` export conditions resolve `browser` and `workerd` builds directly to a lightweight console runtime with no Node built-ins and no `pino` import.
- **No cursor tearing in Ink apps:** The `@mailwoman/logger/ink` transport buffers structured Pino JSON records (or direct logger calls) in a bounded subscriber store so React components render logs inside Ink layout instead of racing with `stderr`.

## Install

```sh
npm install @mailwoman/logger
```

`pino` is an optional peer dependency. Install it in Node services when you want newline-delimited JSON output from `createPinoLogger`. Without it, `createPinoLogger` falls back automatically to the built-in stderr logger.

```sh
npm install @mailwoman/logger pino
```

## Export conditions

| Entry point / condition              | Runtime behavior                                                                   |
| ------------------------------------ | ---------------------------------------------------------------------------------- |
| `@mailwoman/logger` (`node`/default) | Reads `MAILWOMAN_LOG_LEVEL`, writes to `stderr`, supports optional `pino` backend. |
| `@mailwoman/logger` (`browser`)      | Zero Node built-ins, zero `pino` imports, level-filtered `console` backend.        |
| `@mailwoman/logger` (`workerd`)      | Identical lightweight runtime for Cloudflare Workers and edge runtimes.            |
| `@mailwoman/logger/ink`              | Bounded subscriber sink (`createInkLogSink`), Pino stream bridge, and Ink logger.  |

## Usage

### Library and CLI diagnostics

`createLogger` returns a synchronous stderr logger whose threshold defaults to `MAILWOMAN_LOG_LEVEL` (or `warn` when unset):

```ts
import { createLogger } from "@mailwoman/logger"

const log = createLogger({ name: "resolver" })

log.debug("opened local places database")
log.warn("falling back to bundled catalog")
```

Set `MAILWOMAN_LOG_LEVEL` (`trace`, `debug`, `info`, `warn`, `error`, `fatal`) at runtime to inspect lower-severity logs without changing code:

```sh
MAILWOMAN_LOG_LEVEL=debug mailwoman serve
```

### Structured Pino JSON logging under Node

`createPinoLogger` loads `pino` when installed and writes newline-delimited JSON to `stderr` (`fd 2`) by default, or to any custom writable `stream`:

```ts
import { createPinoLogger } from "@mailwoman/logger"

const log = await createPinoLogger({ name: "api", level: "info" })

log.info({ port: 9895, workers: 4 }, "HTTP server listening")
```

### Ink terminal UIs without cursor tearing

Route logs into an `InkLogSink` and subscribe inside a React effect so Ink owns every terminal write.

Direct synchronous logger:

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

Or pipe a Pino logger directly into the same sink with `createInkLogStream`:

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

### Quiet paths and unit tests

Use `silentLogger()` to suppress internal client logging in interactive prompts, and `createCollectorLogger()` to assert on emitted log records without spying on global `console`:

```ts
import { createCollectorLogger, silentLogger } from "@mailwoman/logger"

const quiet = silentLogger()
quiet.warn("discarded")

const { logger, entries } = createCollectorLogger()
logger.warn({ retries: 2 }, "retrying request")
// entries => [{ level: "warn", args: [{ retries: 2 }, "retrying request"] }]
```

## API summary

| Export                  | Entry point             | Purpose                                                                            |
| ----------------------- | ----------------------- | ---------------------------------------------------------------------------------- |
| `createLogger`          | `@mailwoman/logger`     | Synchronous level-filtered stderr/console logger respecting `MAILWOMAN_LOG_LEVEL`. |
| `createPinoLogger`      | `@mailwoman/logger`     | Async Pino JSON logger under Node with automatic fallback to `pinoLight`.          |
| `ConsoleLogger`         | `@mailwoman/logger`     | Shared prefixed console/stderr logger with `.prefix(label)` scoping.               |
| `pinoLight`             | `@mailwoman/logger`     | Lightweight level-filtered logger matching Pino severity levels (`10`–`60`).       |
| `silentLogger`          | `@mailwoman/logger`     | No-op logger for quiet paths and commands that own `stdout`.                       |
| `createCollectorLogger` | `@mailwoman/logger`     | In-memory log collector returning `{ logger, entries }` for tests.                 |
| `readLogLevel`          | `@mailwoman/logger`     | Reads and validates `MAILWOMAN_LOG_LEVEL` with a safe fallback.                    |
| `createInkLogSink`      | `@mailwoman/logger/ink` | Bounded observable store (`push`, `subscribe`, `snapshot`, `clear`).               |
| `createInkLogStream`    | `@mailwoman/logger/ink` | Node `Writable` stream parsing Pino NDJSON lines into an `InkLogSink`.             |
| `createInkLogger`       | `@mailwoman/logger/ink` | Synchronous logger pushing structured records straight into an `InkLogSink`.       |
| `parsePinoLogLine`      | `@mailwoman/logger/ink` | Parses one NDJSON Pino log line into an `InkLogRecord`.                            |

## License

Dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`. See [https://mailwoman.post/license](https://mailwoman.post/license).
