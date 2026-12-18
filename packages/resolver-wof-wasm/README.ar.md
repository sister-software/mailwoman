<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-1d40bc?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

<div dir="rtl">

# @mailwoman/resolver-wof-wasm

محلّل أماكن لبيانات Who's On First يعمل في المتصفح ومبني على [`@sqlite.org/sqlite-wasm`](https://www.npmjs.com/package/@sqlite.org/sqlite-wasm). استعلم عن قواعد بيانات SQLite مستضافة بحجم عدة غيغابايت مباشرة من المتصفح باستخدام طلبات نطاق البايت عبر HTTP المتعددة الإرسال، أو افتح قواعد بيانات أصغر في الذاكرة.

## التثبيت

```sh
npm install @mailwoman/resolver-wof-wasm @sqlite.org/sqlite-wasm
```

## البدء السريع

افتح قاعدة بيانات مرشحين مستضافة عبر طلبات HTTP `Range` باستخدام `openRangeDatabase` واستعلم عنها من خلال `WOFCandidateTableLookup`:

```ts
import { openRangeDatabase } from "@mailwoman/resolver-wof-wasm/httpvfs/database"
import { WOFCandidateTableLookup } from "@mailwoman/resolver-wof-wasm/httpvfs/resolver"

const database = await openRangeDatabase("https://example.com/candidate.db", "/sqlite")
const lookup = new WOFCandidateTableLookup(database)

const matches = await lookup.findPlace({
	text: "Springfield",
	placetype: "locality",
	country: "US",
	limit: 5,
})

lookup.close()
```

المعامل الثاني لـ `openRangeDatabase` هو مجلد من نفس الأصل يحتوي على ملفات تشغيل SQLite المُجهّزة (`range-worker.js` و`fetch-helper.js` و`@sqlite.org/sqlite-wasm`). استدعِ `stageSQLiteRuntimeAssets` من `@mailwoman/resolver-wof-wasm/host-assets` أثناء عملية البناء لنسخ تلك الملفات إلى موضعها. يجب أن يجيب مضيف قاعدة البيانات على طلبات `Range` بالاستجابة `206 Partial Content` والترويسة `Content-Range`.

## استراتيجيات التحميل

- **القراءة بنطاق البايت (`openRangeDatabase`):** تدمج قواعد البيانات المفتوحة عبر Web Worker مشترك واحد لكل عنوان URL مُجهّز لبيئة التشغيل، مدعومًا بذاكرة تخزين مؤقت LRU بسعة 64 MiB مقسمة إلى كتل بحجم 64 KiB. عند تفعيل العزل عبر الأصول (`COOP` و`COEP`)، يقوم مساعد جلب متداخل ببث قراءات النطاق بشكل غير متزامن عبر `SharedArrayBuffer`. وعند إغلاق آخر مقبض، ينتهي العامل المشترك ويحرّر كومة WebAssembly الخاصة به.
- **قراءة الملف بالكامل داخل العامل (`openWholeDatabase`):** تجلب قاعدة بيانات مدمجة (بما في ذلك ملفات `.gz`) إلى الذاكرة داخل العامل المشترك لفهارس دون اتصال بطلب واحد.
- **البحث المباشر بـ FTS5 في الذاكرة (`loadSlimWOFDatabase` + `WOFWasmPlaceLookup`):** تحمّل ملف WOF SQLite صغيرًا أو `Uint8Array` مباشرة إلى `@sqlite.org/sqlite-wasm` لعمليات النشر الثابتة المستقلة:

```ts
import { loadSlimWOFDatabase, WOFWasmPlaceLookup } from "@mailwoman/resolver-wof-wasm"
import wasmURL from "@sqlite.org/sqlite-wasm/sqlite3.wasm?url"

const { db } = await loadSlimWOFDatabase({ source: "/static/wof.db", wasmURL })
using lookup = new WOFWasmPlaceLookup({ db })

const matches = await lookup.findPlace({ text: "Springfield", placetype: "locality", country: "US" })
```

## أدوات البحث والعملاء المستضافون

| المسار الفرعي                                   | الدور                                                                                      |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `@mailwoman/resolver-wof-wasm/httpvfs/database` | `openRangeDatabase` و`openWholeDatabase` و`rangeWorkerMemory` و`isSQLiteReadFailure`       |
| `@mailwoman/resolver-wof-wasm/httpvfs/resolver` | `WOFCandidateTableLookup` و`makeRangePolygonLookup`                                        |
| `@mailwoman/resolver-wof-wasm/host-assets`      | مساعد البناء `stageSQLiteRuntimeAssets` لـ Vite والاستضافات الثابتة                         |
| `@mailwoman/resolver-wof-wasm/browser-cascade`  | تسلسل اختيار الدبوس في المتصفح المتوافق مع مستويات الرموز البريدية في `@mailwoman/codex`   |
| `@mailwoman/resolver-wof-wasm/remote/*`         | عملاء HTTP مكتوبون بأنواع لمسارات الإكمال التلقائي والهندسة ونقاط الاهتمام والشوارع المستضافة |

## حزم ذات صلة

- [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver) — التحليل على مستوى الشجرة ومراحل التماسك
- [`@mailwoman/resolver-wof-sqlite`](https://www.npmjs.com/package/@mailwoman/resolver-wof-sqlite) — النظير المعتمد على SQLite لبيئة Node.js
- [توثيق Mailwoman](https://mailwoman.post)

## الترخيص

مرخّص بترخيص مزدوج بموجب `AGPL-3.0-only OR LicenseRef-Commercial`. يُعفي الترخيص التجاري من التزامات مشاركة الشيفرة المصدرية في AGPL — راجع [mailwoman.post/license](https://mailwoman.post/license). بيانات Who's On First مرخّصة بشكل منفصل بموجب CC-BY 4.0.

</div>
