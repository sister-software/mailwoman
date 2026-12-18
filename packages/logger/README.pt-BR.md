<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-1d40bc?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/logger

Registro estruturado universal para Node.js, navegadores, Cloudflare Workers e interfaces de terminal [Ink](https://github.com/vadimdemedes/ink).

`@mailwoman/logger` resolve três dores de cabeça recorrentes em projetos TypeScript full-stack e CLIs:

- **O `stdout` permanece limpo para pipes e `--json`:** cada linha de diagnóstico no Node é gravada em `stderr` (`fd 2`), para que redirecionar um comando CLI para `jq` nunca quebre por causa de saída de log inesperada.
- **Zero sobrecarga do Node ou do Pino em navegadores e Workers:** as condições de exportação do `package.json` resolvem builds `browser` e `workerd` diretamente para um runtime leve de console, sem módulos internos do Node e sem importação de `pino`.
- **Sem tearing de cursor em aplicativos Ink:** o transporte `@mailwoman/logger/ink` armazena em buffer registros JSON estruturados do Pino (ou chamadas diretas ao logger) em uma store limitada com assinantes para que componentes React renderizem os logs dentro do layout do Ink em vez de disputar com `stderr`.

## Instalação

```sh
npm install @mailwoman/logger
```

`pino` é uma dependência peer opcional. Instale-o em serviços Node quando quiser saída JSON delimitada por quebras de linha de `createPinoLogger`. Sem ele, `createPinoLogger` faz fallback automaticamente para o logger integrado de `stderr`.

```sh
npm install @mailwoman/logger pino
```

## Condições de exportação

| Ponto de entrada / condição          | Comportamento em tempo de execução                                                           |
| ------------------------------------ | -------------------------------------------------------------------------------------------- |
| `@mailwoman/logger` (`node`/default) | Lê `MAILWOMAN_LOG_LEVEL`, grava em `stderr`, oferece suporte ao backend opcional `pino`.     |
| `@mailwoman/logger` (`browser`)      | Zero módulos internos do Node, zero imports de `pino`, backend `console` filtrado por nível. |
| `@mailwoman/logger` (`workerd`)      | Mesmo runtime leve para Cloudflare Workers e runtimes de borda.                              |
| `@mailwoman/logger/ink`              | Sink limitado com assinantes (`createInkLogSink`), ponte de stream Pino e logger Ink.        |

## Uso

### Diagnósticos de bibliotecas e CLI

`createLogger` retorna um logger síncrono de `stderr` cujo limite padrão segue `MAILWOMAN_LOG_LEVEL` (ou `warn` quando não definido):

```ts
import { createLogger } from "@mailwoman/logger"

const log = createLogger({ name: "resolver" })

log.debug("opened local places database")
log.warn("falling back to bundled catalog")
```

Defina `MAILWOMAN_LOG_LEVEL` (`trace`, `debug`, `info`, `warn`, `error`, `fatal`) em tempo de execução para inspecionar logs de severidade menor sem alterar o código:

```sh
MAILWOMAN_LOG_LEVEL=debug mailwoman serve
```

### Logging JSON estruturado com Pino no Node

`createPinoLogger` carrega `pino` quando instalado e grava JSON delimitado por quebras de linha em `stderr` (`fd 2`) por padrão, ou em qualquer `stream` gravável personalizado:

```ts
import { createPinoLogger } from "@mailwoman/logger"

const log = await createPinoLogger({ name: "api", level: "info" })

log.info({ port: 9895, workers: 4 }, "HTTP server listening")
```

### Interfaces de terminal Ink sem tearing de cursor

Direcione os logs para um `InkLogSink` e assine-o dentro de um efeito React para que o Ink controle todas as gravações no terminal.

Logger síncrono direto:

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

Ou redirecione um logger Pino diretamente para o mesmo sink com `createInkLogStream`:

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

### Caminhos silenciosos e testes unitários

Use `silentLogger()` para suprimir o registro interno do cliente em prompts interativos e `createCollectorLogger()` para validar registros emitidos sem espionar o objeto global `console`:

```ts
import { createCollectorLogger, silentLogger } from "@mailwoman/logger"

const quiet = silentLogger()
quiet.warn("discarded")

const { logger, entries } = createCollectorLogger()
logger.warn({ retries: 2 }, "retrying request")
// entries => [{ level: "warn", args: [{ retries: 2 }, "retrying request"] }]
```

## Resumo da API

| Exportação              | Ponto de entrada        | Finalidade                                                                                  |
| ----------------------- | ----------------------- | ------------------------------------------------------------------------------------------- |
| `createLogger`          | `@mailwoman/logger`     | Logger síncrono de `stderr`/`console` filtrado por nível respeitando `MAILWOMAN_LOG_LEVEL`. |
| `createPinoLogger`      | `@mailwoman/logger`     | Logger JSON Pino assíncrono no Node com fallback automático para `pinoLight`.               |
| `ConsoleLogger`         | `@mailwoman/logger`     | Logger `console`/`stderr` compartilhado com prefixo e escopo `.prefix(label)`.              |
| `pinoLight`             | `@mailwoman/logger`     | Logger leve filtrado por nível compatível com os níveis de severidade do Pino (`10`–`60`).  |
| `silentLogger`          | `@mailwoman/logger`     | Logger no-op para caminhos silenciosos e comandos que controlam `stdout`.                   |
| `createCollectorLogger` | `@mailwoman/logger`     | Coletor de logs em memória que retorna `{ logger, entries }` para testes.                   |
| `readLogLevel`          | `@mailwoman/logger`     | Lê e valida `MAILWOMAN_LOG_LEVEL` com um fallback seguro.                                   |
| `createInkLogSink`      | `@mailwoman/logger/ink` | Store observável limitada (`push`, `subscribe`, `snapshot`, `clear`).                       |
| `createInkLogStream`    | `@mailwoman/logger/ink` | Stream `Writable` do Node que analisa linhas NDJSON do Pino em um `InkLogSink`.             |
| `createInkLogger`       | `@mailwoman/logger/ink` | Logger síncrono que envia registros estruturados diretamente para um `InkLogSink`.          |
| `parsePinoLogLine`      | `@mailwoman/logger/ink` | Analisa uma linha de log NDJSON do Pino em um `InkLogRecord`.                               |

## Licença

Duplamente licenciado sob `AGPL-3.0-only OR LicenseRef-Commercial`. Consulte [https://mailwoman.post/license](https://mailwoman.post/license).
