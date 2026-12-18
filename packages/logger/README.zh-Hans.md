<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-1d40bc?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/logger

面向 Node.js、浏览器、Cloudflare Workers 和 [Ink](https://github.com/vadimdemedes/ink) 终端界面的通用结构化日志库。

`@mailwoman/logger` 解决了全栈 TypeScript 项目和 CLI 中的三个常见痛点：

- **保持 `stdout` 干净，适配管道和 `--json`：** Node 下的每一行诊断日志都输出到 `stderr`（`fd 2`），因此将 CLI 命令通过管道传给 `jq` 时绝不会因意外日志输出而中断。
- **在浏览器和 Workers 中零 Node 或 Pino 开销：** `package.json` 的导出条件将 `browser` 和 `workerd` 构建直接解析为轻量级控制台运行时，不包含任何 Node 内置模块或 `pino` 导入。
- **在 Ink 应用中无光标撕裂：** `@mailwoman/logger/ink` 传输层将结构化的 Pino JSON 记录（或直接的日志调用）缓冲在有界订阅存储中，使 React 组件在 Ink 布局内渲染日志，而不会与 `stderr` 产生竞态。

## 安装

```sh
npm install @mailwoman/logger
```

`pino` 是可选的对等依赖（peer dependency）。当您希望在 Node 服务中通过 `createPinoLogger` 输出换行分隔的 JSON 日志时可以安装它。未安装时，`createPinoLogger` 会自动回退到内置的 `stderr` 日志器。

```sh
npm install @mailwoman/logger pino
```

## 导出条件

| 入口点 / 条件                        | 运行时行为                                                            |
| ------------------------------------ | --------------------------------------------------------------------- |
| `@mailwoman/logger` (`node`/default) | 读取 `MAILWOMAN_LOG_LEVEL`，输出到 `stderr`，支持可选的 `pino` 后端。 |
| `@mailwoman/logger` (`browser`)      | 无 Node 内置模块、无 `pino` 导入，按级别过滤的 `console` 后端。       |
| `@mailwoman/logger` (`workerd`)      | 面向 Cloudflare Workers 和边缘运行时的相同轻量级运行时。              |
| `@mailwoman/logger/ink`              | 有界订阅接收器（`createInkLogSink`）、Pino 流桥接器和 Ink 日志器。    |

## 用法

### 库与 CLI 诊断日志

`createLogger` 返回一个同步的 `stderr` 日志器，其默认阈值取自 `MAILWOMAN_LOG_LEVEL`（未设置时默认为 `warn`）：

```ts
import { createLogger } from "@mailwoman/logger"

const log = createLogger({ name: "resolver" })

log.debug("opened local places database")
log.warn("falling back to bundled catalog")
```

在运行时设置 `MAILWOMAN_LOG_LEVEL`（`trace`、`debug`、`info`、`warn`、`error`、`fatal`），无需修改代码即可查看更低严重级别的日志：

```sh
MAILWOMAN_LOG_LEVEL=debug mailwoman serve
```

### Node 下的结构化 Pino JSON 日志

当安装了 `pino` 时，`createPinoLogger` 会加载它，默认将换行分隔的 JSON 写入 `stderr`（`fd 2`），也可写入任意自定义可写 `stream`：

```ts
import { createPinoLogger } from "@mailwoman/logger"

const log = await createPinoLogger({ name: "api", level: "info" })

log.info({ port: 9895, workers: 4 }, "HTTP server listening")
```

### 无光标撕裂的 Ink 终端 UI

将日志路由到 `InkLogSink` 并在 React effect 中订阅，从而由 Ink 统一接管所有终端写入。

直接同步日志器：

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

或者使用 `createInkLogStream` 将 Pino 日志器直接管道输出到同一个接收器：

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

### 静默路径与单元测试

使用 `silentLogger()` 在交互式提示中抑制内部客户端日志，使用 `createCollectorLogger()` 在不监听全局 `console` 的情况下对发出的日志记录进行断言：

```ts
import { createCollectorLogger, silentLogger } from "@mailwoman/logger"

const quiet = silentLogger()
quiet.warn("discarded")

const { logger, entries } = createCollectorLogger()
logger.warn({ retries: 2 }, "retrying request")
// entries => [{ level: "warn", args: [{ retries: 2 }, "retrying request"] }]
```

## API 摘要

| 导出项                  | 入口点                  | 用途                                                                     |
| ----------------------- | ----------------------- | ------------------------------------------------------------------------ |
| `createLogger`          | `@mailwoman/logger`     | 遵循 `MAILWOMAN_LOG_LEVEL` 的同步按级别过滤 `stderr`/`console` 日志器。  |
| `createPinoLogger`      | `@mailwoman/logger`     | Node 下的异步 Pino JSON 日志器，自动回退到 `pinoLight`。                 |
| `ConsoleLogger`         | `@mailwoman/logger`     | 支持 `.prefix(label)` 作用域划分的共享带前缀 `console`/`stderr` 日志器。 |
| `pinoLight`             | `@mailwoman/logger`     | 匹配 Pino 严重级别（`10`–`60`）的轻量级按级别过滤日志器。                |
| `silentLogger`          | `@mailwoman/logger`     | 用于静默路径和独占 `stdout` 的命令的空操作日志器。                       |
| `createCollectorLogger` | `@mailwoman/logger`     | 面向测试的内存日志收集器，返回 `{ logger, entries }`。                   |
| `readLogLevel`          | `@mailwoman/logger`     | 读取并校验 `MAILWOMAN_LOG_LEVEL`，带有安全回退值。                       |
| `createInkLogSink`      | `@mailwoman/logger/ink` | 有界可观察存储（`push`、`subscribe`、`snapshot`、`clear`）。             |
| `createInkLogStream`    | `@mailwoman/logger/ink` | 将 Pino NDJSON 行解析写入 `InkLogSink` 的 Node `Writable` 流。           |
| `createInkLogger`       | `@mailwoman/logger/ink` | 将结构化记录直接推送到 `InkLogSink` 的同步日志器。                       |
| `parsePinoLogLine`      | `@mailwoman/logger/ink` | 将单行 NDJSON Pino 日志解析为 `InkLogRecord`。                           |

## 许可证

采用 `AGPL-3.0-only OR LicenseRef-Commercial` 双重许可。详见 [https://mailwoman.post/license](https://mailwoman.post/license)。
