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

# @mailwoman/resolver

حوّل المقاطع المحلّلة في `AddressTree` إلى أماكن حقيقية وإحداثيات وتسلسل إداري. يتولّى `@mailwoman/resolver` ترتيب المرشحين وفحوصات التماسك الجغرافي وترتيب التخصيص، مع بقائه مستقلاً عن أي قاعدة بيانات أو طبقة نقل بعينها.

## التثبيت

```sh
npm install @mailwoman/resolver
```

## البدء السريع

اربط `createWOFResolver` مع أي `ResolverBackend`، مثل [`@mailwoman/resolver-wof-sqlite`](https://www.npmjs.com/package/@mailwoman/resolver-wof-sqlite) في Node أو [`@mailwoman/resolver-wof-wasm`](https://www.npmjs.com/package/@mailwoman/resolver-wof-wasm) في المتصفح:

```ts
import { createWOFResolver } from "@mailwoman/resolver"
import { WOFCandidateTableLookup } from "@mailwoman/resolver-wof-sqlite"

using backend = new WOFCandidateTableLookup({ databasePath: "/path/to/candidate.db" })
const resolver = createWOFResolver(backend)

const resolved = await resolver.resolveTree(tree)
```

تُعيد `resolveTree` شجرة `AddressTree` جديدة تتضمّن فيها العُقد المطابَقة حقول `lat` و`lon` ومعرّف `placeID` مسبوقاً باسم المصدر (مثل `wof:85940195`) وبيانات وصفية من المحلّل الجغرافي. أما المقاطع غير المطابَقة فتبقى دون تغيير.

## تصميم مستقل عن الواجهة الخلفية

تقبل `createWOFResolver` أي كائن يحقّق واجهة `ResolverBackend` من `@mailwoman/core/resolver`. استخدم `RemoteResolver` من `@mailwoman/resolver` لتفويض مطابقة الشجرة عبر HTTP عندما لا يتوفر دليل أماكن محلي.

تظل هناك قاعدتان ثابتتان عبر كل واجهة خلفية:

- **الإحداثيات المفقودة تبقى غائبة.** السجلات غير المحددة الموقع في دليل الأماكن (`0, 0`) لا تضيف `lat` أو `lon` أبداً، ولذلك يدل `node.lat != null` دائماً على موقع حقيقي.
- **المقاطع غير المحلولة تبقى غير محلولة.** لا يخترع المحلّل نقطة مركزية أبداً ولا يحذف مقطعاً محلّلاً فشل البحث عنه.

## التماسك والترتيب

تنتج المطابقة المستقلة لكل مقطع على حدة تناقضات جغرافية بين الأماكن المتشابهة بالاسم. يُنفّذ المحلّل تمريرات على مستوى الشجرة بالكامل للحفاظ على تماسك النتائج:

| المسار الفرعي                                    | الدور                                                             |
| ------------------------------------------------ | ----------------------------------------------------------------- |
| `@mailwoman/resolver/resolve`                    | اجتياز الشجرة من الأعلى إلى الأسفل عبر `createWOFResolver`          |
| `@mailwoman/resolver/admin/winner`               | `adminLadderForNodes` و`resolvedSpecificity` لاختيار المكان الفائز |
| `@mailwoman/resolver/admin/containment`          | تقسيم المرشحين وفق الاحتواء الإداري                                 |
| `@mailwoman/resolver/postcode/country-coherence` | التحقق من توافق شكل الرمز البريدي مع الدولة المُستنتَجة             |
| `@mailwoman/resolver/postcode/shape-coherence`   | استبعاد مقاطع الرموز البريدية غير المنطقية وفق صياغة الدولة       |
| `@mailwoman/resolver/span-rescore`               | استخدام العُقد المجاورة المحلولة كدليل للمقاطع الغامضة             |
| `@mailwoman/resolver/street/evidence`            | ترتيب المناطق السكنية باستخدام المطابقات على مستوى الشارع         |
| `@mailwoman/resolver/plausibility`               | اكتشاف الإحداثيات المحلولة الواقعة خارج الدولة المتوقعة            |
| `@mailwoman/resolver/remote-resolver`            | عميل HTTP الخاص بـ `RemoteResolver`                               |

تتكيّف دقة الرموز البريدية مع النظام البريدي لكل دولة: فالرموز البريدية على مستوى الوحدة (مثل رموز الوحدات في المملكة المتحدة، وPC6 الهولندية، وLDUs الحضرية الكندية) والرموز البريدية الألمانية الدقيقة تتقدّم في الترتيب على المناطق السكنية، بينما تأتي رموز المناطق الأوسع تحتها.

## حزم ذات صلة

- [`@mailwoman/resolver-wof-sqlite`](https://www.npmjs.com/package/@mailwoman/resolver-wof-sqlite) — واجهة SQLite الخلفية لـ Who's On First في Node.js
- [`@mailwoman/resolver-wof-wasm`](https://www.npmjs.com/package/@mailwoman/resolver-wof-wasm) — واجهة المتصفح الخلفية لـ Who's On First عبر WebAssembly ونطاقات HTTP
- [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core) — نوعا `AddressTree` و`ResolverBackend`
- [وثائق Mailwoman](https://mailwoman.post)

## الترخيص

مرخّص بترخيص مزدوج تحت `AGPL-3.0-only OR LicenseRef-Commercial`. يُعفي الترخيص التجاري من التزامات مشاركة الشيفرة المصدرية في AGPL — راجع [mailwoman.post/license](https://mailwoman.post/license).

</div>
