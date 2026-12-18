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
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-1d40bc?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/logger

Node.js, 브라우저, Cloudflare Workers 및 [Ink](https://github.com/vadimdemedes/ink) 터미널 UI를 위한 범용 구조화 로깅 패키지입니다.

`@mailwoman/logger`는 풀스택 TypeScript 프로젝트와 CLI에서 반복적으로 발생하는 세 가지 문제를 해결합니다.

- **파이프와 `--json`을 위해 `stdout`을 깨끗하게 유지:** Node의 모든 진단 로그는 `stderr`(`fd 2`)로 출력되므로, CLI 명령을 `jq`로 파이핑할 때 의도치 않은 로그 출력 때문에 깨지지 않습니다.
- **브라우저 및 Workers에서 Node·Pino 오버헤드 제로:** `package.json`의 내보내기 조건이 `browser`와 `workerd` 빌드를 Node 내장 모듈과 `pino` 임포트가 전혀 없는 경량 콘솔 런타임으로 직접 해석합니다.
- **Ink 앱에서 커서 깨짐 방지:** `@mailwoman/logger/ink` 트랜스포트는 구조화된 Pino JSON 레코드(또는 직접 로거 호출)를 크기 제한이 있는 구독자 스토어에 버퍼링하여 React 컴포넌트가 `stderr`와 경합하지 않고 Ink 레이아웃 내부에 로그를 렌더링하도록 합니다.

## 설치

```sh
npm install @mailwoman/logger
```

`pino`는 선택적 peer dependency입니다. Node 서비스에서 `createPinoLogger`의 줄바꿈 구분 JSON 출력을 원할 때 설치하세요. 설치되어 있지 않으면 `createPinoLogger`가 자동으로 내장 `stderr` 로거로 폴백합니다.

```sh
npm install @mailwoman/logger pino
```

## 내보내기 조건

| 진입점 / 조건                        | 런타임 동작                                                                   |
| ------------------------------------ | ----------------------------------------------------------------------------- |
| `@mailwoman/logger` (`node`/default) | `MAILWOMAN_LOG_LEVEL`을 읽고 `stderr`에 출력하며 선택적 `pino` 백엔드를 지원. |
| `@mailwoman/logger` (`browser`)      | Node 내장 모듈 없음, `pino` 임포트 없음, 레벨 필터링 `console` 백엔드.        |
| `@mailwoman/logger` (`workerd`)      | Cloudflare Workers 및 엣지 런타임을 위한 동일한 경량 런타임.                  |
| `@mailwoman/logger/ink`              | 크기 제한 구독자 싱크(`createInkLogSink`), Pino 스트림 브리지, Ink 로거.      |

## 사용법

### 라이브러리 및 CLI 진단

`createLogger`는 기본 임계값이 `MAILWOMAN_LOG_LEVEL`(미설정 시 `warn`)인 동기 `stderr` 로거를 반환합니다.

```ts
import { createLogger } from "@mailwoman/logger"

const log = createLogger({ name: "resolver" })

log.debug("opened local places database")
log.warn("falling back to bundled catalog")
```

런타임에 `MAILWOMAN_LOG_LEVEL`(`trace`, `debug`, `info`, `warn`, `error`, `fatal`)을 설정하면 코드를 수정하지 않고도 더 낮은 심각도의 로그를 확인할 수 있습니다.

```sh
MAILWOMAN_LOG_LEVEL=debug mailwoman serve
```

### Node에서 구조화된 Pino JSON 로깅

`createPinoLogger`는 `pino`가 설치된 경우 이를 로드하여 기본적으로 `stderr`(`fd 2`)에 줄바꿈 구분 JSON을 기록하며, 사용자 지정 쓰기 가능 `stream`으로도 출력할 수 있습니다.

```ts
import { createPinoLogger } from "@mailwoman/logger"

const log = await createPinoLogger({ name: "api", level: "info" })

log.info({ port: 9895, workers: 4 }, "HTTP server listening")
```

### 커서 깨짐 없는 Ink 터미널 UI

로그를 `InkLogSink`로 라우팅하고 React effect 안에서 구독하면 Ink가 모든 터미널 쓰기를 제어할 수 있습니다.

직접 동기 로거:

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

또는 `createInkLogStream`을 사용해 Pino 로거를 동일한 싱크로 직접 파이핑할 수 있습니다.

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

### 무음 경로 및 단위 테스트

대화형 프롬프트에서 내부 클라이언트 로깅을 억제하려면 `silentLogger()`를 사용하고, 전역 `console`을 감시하지 않고 출력된 로그 레코드를 검증하려면 `createCollectorLogger()`를 사용하세요.

```ts
import { createCollectorLogger, silentLogger } from "@mailwoman/logger"

const quiet = silentLogger()
quiet.warn("discarded")

const { logger, entries } = createCollectorLogger()
logger.warn({ retries: 2 }, "retrying request")
// entries => [{ level: "warn", args: [{ retries: 2 }, "retrying request"] }]
```

## API 요약

| 내보내기                | 진입점                  | 용도                                                                       |
| ----------------------- | ----------------------- | -------------------------------------------------------------------------- |
| `createLogger`          | `@mailwoman/logger`     | `MAILWOMAN_LOG_LEVEL`을 따르는 동기 레벨 필터링 `stderr`/`console` 로거.   |
| `createPinoLogger`      | `@mailwoman/logger`     | `pinoLight`로 자동 폴백되는 Node용 비동기 Pino JSON 로거.                  |
| `ConsoleLogger`         | `@mailwoman/logger`     | `.prefix(label)` 범위 지정을 지원하는 공용 접두사 `console`/`stderr` 로거. |
| `pinoLight`             | `@mailwoman/logger`     | Pino 심각도 수준(`10`–`60`)과 일치하는 경량 레벨 필터링 로거.              |
| `silentLogger`          | `@mailwoman/logger`     | 무음 경로 및 `stdout`을 점유하는 명령을 위한 no-op 로거.                   |
| `createCollectorLogger` | `@mailwoman/logger`     | 테스트용으로 `{ logger, entries }`를 반환하는 인메모리 로그 수집기.        |
| `readLogLevel`          | `@mailwoman/logger`     | 안전한 폴백과 함께 `MAILWOMAN_LOG_LEVEL`을 읽고 검증합니다.                |
| `createInkLogSink`      | `@mailwoman/logger/ink` | 크기 제한 관찰 가능 스토어(`push`, `subscribe`, `snapshot`, `clear`).      |
| `createInkLogStream`    | `@mailwoman/logger/ink` | Pino NDJSON 줄을 파싱해 `InkLogSink`에 전달하는 Node `Writable` 스트림.    |
| `createInkLogger`       | `@mailwoman/logger/ink` | 구조화된 레코드를 `InkLogSink`로 직접 전달하는 동기 로거.                  |
| `parsePinoLogLine`      | `@mailwoman/logger/ink` | 한 줄의 NDJSON Pino 로그를 `InkLogRecord`로 파싱합니다.                    |

## 라이선스

`AGPL-3.0-only OR LicenseRef-Commercial` 이중 라이선스로 제공됩니다. [https://mailwoman.post/license](https://mailwoman.post/license)를 참고하세요.
