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

# @mailwoman/browser-runtime

شغّل محلّل العناوين العصبي والمُرمّز الجغرافي من Mailwoman مباشرة داخل المتصفح أو ضمن Web Worker — دون أي رحلات ذهاب وإياب إلى الخادم، بدعم من WebAssembly SIMD وحزم الدول غير المتصلة بالإنترنت المُتحقَّق منها عبر SHA-256.

يجلب `@mailwoman/browser-runtime` بيانات الإصدارات المُرقَّمة، ويبث أوزان `model.mwn1` المضغوطة ومحولات FST المدمجة والمعاجم الثنائية مع فحوصات السلامة، ويبقي الاستدلال خارج الخيط الرئيسي.

## التثبيت

```sh
npm install @mailwoman/browser-runtime
```

## البدء السريع (محلّل Web Worker)

أبقِ استدلال WASM خارج الخيط الرئيسي باستخدام `ParserWorkerClient`. أنشئ ملف دخول للـ worker من سطر واحد:

```ts
// parser.worker.ts
import "@mailwoman/browser-runtime/parser-worker/worker"
```

ثم شغّل الـ worker من تطبيقك، وحمّل بيان الإصدار الافتراضي، وحلّل العناوين محلياً:

```ts
import { fetchReleasesManifest } from "@mailwoman/browser-runtime"
import { GLOBAL_RELEASE_LOCALE } from "@mailwoman/browser-runtime/classify"
import { ParserWorkerClient } from "@mailwoman/browser-runtime/parser-worker/client"

const worker = new Worker(new URL("./parser.worker.ts", import.meta.url), { type: "module" })
using client = new ParserWorkerClient(worker)

const manifest = await fetchReleasesManifest(GLOBAL_RELEASE_LOCALE)
const release = manifest?.releases.find((entry) => entry.version === manifest.defaultVersion)

if (manifest && release) {
	const controller = new AbortController()
	await client.loadRelease(
		release,
		{
			signal: controller.signal,
			setProgress: (message) => console.log(message),
			setStepLabels: () => {},
			setStepIndex: () => {},
			setBackend: () => {},
		},
		{ locale: manifest.locale }
	)

	const result = await client.classify("1600 Amphitheatre Parkway, Mountain View, CA 94043")
	console.log(result.nodes)
}
```

هل تريد قالب بداية كامل بـ Vite + TypeScript موصولاً بهذا الـ worker؟ شغّل `npm create mailwoman -- --template checkout-browser`.

## حزم الدول دون اتصال

خزّن مسبقاً في ذاكرة التخزين المؤقت للمتصفح (Cache API) النموذج ونواة WASM ومحول FST المدمج والملفات الثنائية للرموز البريدية وطبقات SQLite الاختيارية لدولة واحدة مع التحقق عبر SHA-256:

```ts
import {
	buildOfflineCountryPackManifest,
	createOfflineCacheFetch,
	fetchReleasesManifest,
	precacheOfflineCountryPack,
} from "@mailwoman/browser-runtime"

const manifest = await fetchReleasesManifest()
const release = manifest?.releases.find((entry) => entry.version === manifest.defaultVersion)

if (release) {
	const pack = buildOfflineCountryPackManifest({ release, country: "GB" })
	const receipt = await precacheOfflineCountryPack(pack, globalThis.caches, globalThis.fetch)
	console.log(`Cached ${receipt.assetCount} verified assets (${receipt.totalBytes} bytes)`)

	// Strict offline fetch wrapper — answers from cache or throws NetworkOfflineError
	const offlineFetch = createOfflineCacheFetch(globalThis.caches, pack.cacheName)
}
```

## الصادرات الرئيسية

| الصادر / المسار الفرعي                            | الغرض                                                                            |
| ------------------------------------------------- | -------------------------------------------------------------------------------- |
| `fetchReleasesManifest`                           | يجلب بيان `releases.json` الخاص بلغة/منطقة ويُوحّد تنسيقه                          |
| `loadReleaseAssets`                               | يحمّل المصنّف والمُعاير ومحولات FST وفهارس الأزواج ودليل الأماكن الاختياري بنطاقات HTTP |
| `buildOfflineCountryPackManifest`                 | يبني بيان أصول حتمي لدولة واحدة وفق معيار ISO 3166-1 alpha-2                     |
| `precacheOfflineCountryPack`                      | ينزّل حزمة دولة ويتحقق منها عبر SHA-256 ويخزنها في `CacheStorage`                 |
| `createOfflineCacheFetch`                         | يغلّف مخزناً مخزّناً مسبقاً كدالة `fetch` ويطلق `NetworkOfflineError` عند عدم العثور  |
| `@mailwoman/browser-runtime/parser-worker/client` | غلاف RPC لـ `ParserWorkerClient` مع تمرير التقدّم ودعم `Symbol.dispose`            |
| `@mailwoman/browser-runtime/parser-worker/worker` | معالج Web Worker ذاتي التسجيل للاستدلال العصبي والإكمال التلقائي عبر FST            |

## الترخيص

مرخّص بترخيص مزدوج تحت `AGPL-3.0-only OR LicenseRef-Commercial`. يُعفي الترخيص التجاري من التزامات مشاركة الشيفرة المصدرية في AGPL — راجع [mailwoman.post/license](https://mailwoman.post/license).

</div>
