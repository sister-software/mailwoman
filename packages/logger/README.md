# @mailwoman/logger

Structured logging for Mailwoman packages, CLIs, browsers, and Cloudflare Workers.

- **Node (`default` / `node` export):** Pino-backed structured logger (`createPinoLogger`) and level-filtered stderr console logger (`createLogger`, `ConsoleLogger`) reading `MAILWOMAN_LOG_LEVEL` (defaults to `warn`). Every diagnostic line writes to `stderr` so machine-readable `stdout` (such as `--json` output) stays clean.
- **Browser and Cloudflare Workers (`browser` / `workerd` export):** Lightweight runtime with zero Node built-ins and zero Pino imports (`pinoLight`, `ConsoleLogger`, `silentLogger`, `createCollectorLogger`).
- **Ink UI transport (`@mailwoman/logger/ink`):** `createInkLogSink`, `createInkLogStream`, and `createInkLogger` buffer structured Pino records in memory and notify subscribers so Ink components can render log lines inside React state without cursor tearing.

## Usage

```ts
import { createLogger, silentLogger } from "@mailwoman/logger"

const log = createLogger({ name: "resolver" })
log.debug("opened local places database")
log.warn("falling back to bundled catalog")
```

With Ink:

```ts
import { createInkLogger, createInkLogSink } from "@mailwoman/logger/ink"

const sink = createInkLogSink({ maxEntries: 50 })
const log = createInkLogger(sink, { name: "serve", level: "info" })
log.info({ port: 9895 }, "HTTP server listening")
```

## License

Dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`. See [https://mailwoman.post/license](https://mailwoman.post/license).
