<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-active.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

<div dir="rtl">

# @mailwoman/logger

تسجيل منظّم شامل لـ Node.js والمتصفحات وCloudflare Workers وواجهات سطر الأوامر التفاعلية [Ink](https://github.com/vadimdemedes/ink).

يحل `@mailwoman/logger` ثلاث مشكلات متكررة في مشاريع TypeScript المتكاملة وأدوات سطر الأوامر:

- **يبقى `stdout` نظيفًا للأنابيب و`--json`:** يُكتب كل سطر تشخيصي في Node إلى `stderr` (`fd 2`)، حتى لا يتعطل تمرير أمر CLI إلى `jq` أبدًا بسبب مخرجات سجل غير متوقعة.
- **دون أي عبء من Node أو Pino في المتصفحات وWorkers:** تحل شروط التصدير في `package.json` بناءات `browser` و`workerd` مباشرة إلى بيئة تشغيل خفيفة لوحدة التحكم دون وحدات Node المدمجة ودون استيراد `pino`.
- **دون تقطّع المؤشر في تطبيقات Ink:** يخزّن ناقل `@mailwoman/logger/ink` سجلات Pino JSON المنظّمة (أو استدعاءات المسجّل المباشرة) مؤقتًا في مخزن محدود للمشتركين بحيث تعرض مكونات React السجلات داخل تخطيط Ink بدلًا من التنافس مع `stderr`.

## التثبيت

```sh
npm install @mailwoman/logger
```

تُعد `pino` اعتمادية نظيرة (`peer dependency`) اختيارية. ثبّتها في خدمات Node عندما ترغب في مخرجات JSON مفصولة بأسطر جديدة من `createPinoLogger`. وبدونها، يعود `createPinoLogger` تلقائيًا إلى مسجّل `stderr` المدمج.

```sh
npm install @mailwoman/logger pino
```

## شروط التصدير

| نقطة الدخول / الشرط                  | سلوك وقت التشغيل                                                                  |
| ------------------------------------ | --------------------------------------------------------------------------------- |
| `@mailwoman/logger` (`node`/default) | يقرأ `MAILWOMAN_LOG_LEVEL`، ويكتب إلى `stderr`، ويدعم الخلفية الاختيارية `pino`.   |
| `@mailwoman/logger` (`browser`)      | بلا وحدات Node مدمجة، وبلا استيراد لـ `pino`، مع خلفية `console` مُرشَّحة حسب المستوى. |
| `@mailwoman/logger` (`workerd`)      | بيئة التشغيل الخفيفة نفسها لـ Cloudflare Workers وبيئات الحافة.                   |
| `@mailwoman/logger/ink`              | مصبّ محدود للمشتركين (`createInkLogSink`)، وجسر تدفق Pino، ومسجّل Ink.              |

## الاستخدام

### تشخيصات المكتبات وواجهة سطر الأوامر

تعيد `createLogger` مسجّل `stderr` متزامنًا يكون مستواه الافتراضي `MAILWOMAN_LOG_LEVEL` (أو `warn` عندما لا يكون مضبوطًا):

```ts
import { createLogger } from "@mailwoman/logger"

const log = createLogger({ name: "resolver" })

log.debug("opened local places database")
log.warn("falling back to bundled catalog")
```

اضبط `MAILWOMAN_LOG_LEVEL` (`trace` و`debug` و`info` و`warn` و`error` و`fatal`) في وقت التشغيل لفحص السجلات ذات الخطورة الأقل دون تعديل الشيفرة:

```sh
MAILWOMAN_LOG_LEVEL=debug mailwoman serve
```

### تسجيل JSON منظّم باستخدام Pino في Node

تحمّل `createPinoLogger` حزمة `pino` عند تثبيتها وتكتب JSON مفصولًا بأسطر جديدة إلى `stderr` (`fd 2`) افتراضيًا، أو إلى أي `stream` قابل للكتابة ومخصّص:

```ts
import { createPinoLogger } from "@mailwoman/logger"

const log = await createPinoLogger({ name: "api", level: "info" })

log.info({ port: 9895, workers: 4 }, "HTTP server listening")
```

### واجهات Ink الطرفية دون تقطّع المؤشر

وجّه السجلات إلى `InkLogSink` واشترك فيها داخل تأثير React حتى يتحكم Ink بكل عملية كتابة على الطرفية.

مسجّل متزامن مباشر:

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

أو مرّر مسجّل Pino مباشرة إلى المصبّ نفسه باستخدام `createInkLogStream`:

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

### المسارات الصامتة واختبارات الوحدة

استخدم `silentLogger()` لكتم تسجيل العميل الداخلي في المطالبات التفاعلية، و`createCollectorLogger()` للتحقق من السجلات الصادرة دون التجسس على الكائن العام `console`:

```ts
import { createCollectorLogger, silentLogger } from "@mailwoman/logger"

const quiet = silentLogger()
quiet.warn("discarded")

const { logger, entries } = createCollectorLogger()
logger.warn({ retries: 2 }, "retrying request")
// entries => [{ level: "warn", args: [{ retries: 2 }, "retrying request"] }]
```

## ملخص واجهة البرمجة

| التصدير                 | نقطة الدخول             | الغرض                                                                         |
| ----------------------- | ----------------------- | ----------------------------------------------------------------------------- |
| `createLogger`          | `@mailwoman/logger`     | مسجّل `stderr`/`console` متزامن ومُرشَّح حسب المستوى يحترم `MAILWOMAN_LOG_LEVEL`. |
| `createPinoLogger`      | `@mailwoman/logger`     | مسجّل Pino JSON غير متزامن في Node مع رجوع تلقائي إلى `pinoLight`.             |
| `ConsoleLogger`         | `@mailwoman/logger`     | مسجّل `console`/`stderr` مشترك ببادئة مع تحديد النطاق عبر `.prefix(label)`.    |
| `pinoLight`             | `@mailwoman/logger`     | مسجّل خفيف مُرشَّح حسب المستوى يطابق مستويات خطورة Pino (`10`–`60`).              |
| `silentLogger`          | `@mailwoman/logger`     | مسجّل بلا أثر للمسارات الصامتة والأوامر التي تتحكم في `stdout`.                  |
| `createCollectorLogger` | `@mailwoman/logger`     | جامع سجلات في الذاكرة يعيد `{ logger, entries }` للاختبارات.                    |
| `readLogLevel`          | `@mailwoman/logger`     | يقرأ `MAILWOMAN_LOG_LEVEL` ويتحقق من صحته مع قيمة بديلة آمنة.                 |
| `createInkLogSink`      | `@mailwoman/logger/ink` | مخزن قابل للمراقبة محدود السعة (`push` و`subscribe` و`snapshot` و`clear`).    |
| `createInkLogStream`    | `@mailwoman/logger/ink` | تدفق Node `Writable` يحلّل أسطر Pino NDJSON إلى `InkLogSink`.                  |
| `createInkLogger`       | `@mailwoman/logger/ink` | مسجّل متزامن يدفع السجلات المنظّمة مباشرة إلى `InkLogSink`.                      |
| `parsePinoLogLine`      | `@mailwoman/logger/ink` | يحلّل سطر سجل Pino NDJSON واحدًا إلى `InkLogRecord`.                            |

## الترخيص

مرخّص بموجب `MIT` (راجع [`LICENSE`](./LICENSE)). تبقى حزم Mailwoman الأساسية مرخّصة ترخيصًا مزدوجًا بموجب `AGPL-3.0-only OR LicenseRef-Commercial` (راجع [mailwoman.post/license](https://mailwoman.post/license)).

</div>
