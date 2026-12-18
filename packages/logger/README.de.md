<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-1d40bc?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/logger

Universelles strukturiertes Logging für Node.js, Browser, Cloudflare Workers und [Ink](https://github.com/vadimdemedes/ink)-Terminal-UIs.

`@mailwoman/logger` löst drei wiederkehrende Probleme in Full-Stack-TypeScript-Projekten und CLIs:

- **Stdout bleibt sauber für Pipes und `--json`:** Jede Diagnosezeile unter Node schreibt nach `stderr` (`fd 2`), sodass das Weiterleiten eines CLI-Befehls an `jq` niemals durch unerwünschte Log-Ausgaben fehlschlägt.
- **Kein Node- oder Pino-Overhead in Browsern und Workers:** Exportbedingungen in `package.json` lösen `browser`- und `workerd`-Builds direkt auf eine leichtgewichtige Konsolen-Laufzeit ohne Node-Built-ins und ohne `pino`-Import auf.
- **Kein Cursor-Tearing in Ink-Apps:** Der `@mailwoman/logger/ink`-Transport puffert strukturierte Pino-JSON-Datensätze (oder direkte Logger-Aufrufe) in einem begrenzten Subscriber-Store, sodass React-Komponenten Protokolle innerhalb des Ink-Layouts rendern, statt mit `stderr` zu konkurrieren.

## Installation

```sh
npm install @mailwoman/logger
```

`pino` ist eine optionale Peer-Abhängigkeit. Installieren Sie es in Node-Diensten, wenn Sie zeilengetrennte JSON-Ausgaben von `createPinoLogger` wünschen. Ohne `pino` fällt `createPinoLogger` automatisch auf den integrierten `stderr`-Logger zurück.

```sh
npm install @mailwoman/logger pino
```

## Exportbedingungen

| Einstiegspunkt / Bedingung           | Laufzeitverhalten                                                                           |
| ------------------------------------ | ------------------------------------------------------------------------------------------- |
| `@mailwoman/logger` (`node`/default) | Liest `MAILWOMAN_LOG_LEVEL`, schreibt nach `stderr`, unterstützt optionales `pino`-Backend. |
| `@mailwoman/logger` (`browser`)      | Keine Node-Built-ins, keine `pino`-Imports, nach Level gefiltertes `console`-Backend.       |
| `@mailwoman/logger` (`workerd`)      | Identische leichtgewichtige Laufzeit für Cloudflare Workers und Edge-Laufzeiten.            |
| `@mailwoman/logger/ink`              | Begrenzter Subscriber-Sink (`createInkLogSink`), Pino-Stream-Brücke und Ink-Logger.         |

## Verwendung

### Bibliotheks- und CLI-Diagnose

`createLogger` gibt einen synchronen `stderr`-Logger zurück, dessen Schwellenwert standardmäßig auf `MAILWOMAN_LOG_LEVEL` (oder `warn`, falls nicht gesetzt) liegt:

```ts
import { createLogger } from "@mailwoman/logger"

const log = createLogger({ name: "resolver" })

log.debug("opened local places database")
log.warn("falling back to bundled catalog")
```

Setzen Sie `MAILWOMAN_LOG_LEVEL` (`trace`, `debug`, `info`, `warn`, `error`, `fatal`) zur Laufzeit, um Protokolle niedrigerer Schweregrade ohne Codeänderungen einzusehen:

```sh
MAILWOMAN_LOG_LEVEL=debug mailwoman serve
```

### Strukturiertes Pino-JSON-Logging unter Node

`createPinoLogger` lädt `pino`, sobald es installiert ist, und schreibt standardmäßig zeilengetrenntes JSON nach `stderr` (`fd 2`) oder in einen beliebigen beschreibbaren `stream`:

```ts
import { createPinoLogger } from "@mailwoman/logger"

const log = await createPinoLogger({ name: "api", level: "info" })

log.info({ port: 9895, workers: 4 }, "HTTP server listening")
```

### Ink-Terminal-UIs ohne Cursor-Tearing

Leiten Sie Protokolle in einen `InkLogSink` und abonnieren Sie diesen in einem React-Effekt, sodass Ink jede Terminalausgabe steuert.

Direkter synchroner Logger:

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

Oder leiten Sie einen Pino-Logger mit `createInkLogStream` direkt in denselben Sink:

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

### Stille Pfade und Unit-Tests

Verwenden Sie `silentLogger()`, um internes Client-Logging in interaktiven Eingabeaufforderungen zu unterdrücken, und `createCollectorLogger()`, um ausgegebene Log-Datensätze zu prüfen, ohne das globale `console`-Objekt zu überwachen:

```ts
import { createCollectorLogger, silentLogger } from "@mailwoman/logger"

const quiet = silentLogger()
quiet.warn("discarded")

const { logger, entries } = createCollectorLogger()
logger.warn({ retries: 2 }, "retrying request")
// entries => [{ level: "warn", args: [{ retries: 2 }, "retrying request"] }]
```

## API-Übersicht

| Export                  | Einstiegspunkt          | Zweck                                                                                       |
| ----------------------- | ----------------------- | ------------------------------------------------------------------------------------------- |
| `createLogger`          | `@mailwoman/logger`     | Synchroner, nach Level gefilterter `stderr`/`console`-Logger gemäß `MAILWOMAN_LOG_LEVEL`.   |
| `createPinoLogger`      | `@mailwoman/logger`     | Asynchroner Pino-JSON-Logger unter Node mit automatischem Fallback auf `pinoLight`.         |
| `ConsoleLogger`         | `@mailwoman/logger`     | Gemeinsamer präfixierter `console`/`stderr`-Logger mit `.prefix(label)`-Bereichsbildung.    |
| `pinoLight`             | `@mailwoman/logger`     | Leichtgewichtiger, nach Level gefilterter Logger passend zu Pino-Schweregraden (`10`–`60`). |
| `silentLogger`          | `@mailwoman/logger`     | No-op-Logger für stille Pfade und Befehle, die `stdout` beanspruchen.                       |
| `createCollectorLogger` | `@mailwoman/logger`     | In-Memory-Log-Sammler, der `{ logger, entries }` für Tests zurückgibt.                      |
| `readLogLevel`          | `@mailwoman/logger`     | Liest und validiert `MAILWOMAN_LOG_LEVEL` mit einem sicheren Standardwert.                  |
| `createInkLogSink`      | `@mailwoman/logger/ink` | Begrenzter beobachtbarer Store (`push`, `subscribe`, `snapshot`, `clear`).                  |
| `createInkLogStream`    | `@mailwoman/logger/ink` | Node-`Writable`-Stream, der Pino-NDJSON-Zeilen in einen `InkLogSink` parst.                 |
| `createInkLogger`       | `@mailwoman/logger/ink` | Synchroner Logger, der strukturierte Datensätze direkt in einen `InkLogSink` schreibt.      |
| `parsePinoLogLine`      | `@mailwoman/logger/ink` | Parst eine NDJSON-Pino-Logzeile in einen `InkLogRecord`.                                    |

## Lizenz

Doppelt lizenziert unter `AGPL-3.0-only OR LicenseRef-Commercial`. Siehe [https://mailwoman.post/license](https://mailwoman.post/license).
