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

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/static/img/mailwoman-seal-magenta.svg">
    <img src="docs/static/img/mailwoman-seal-navy.svg" alt="" width="96" height="96">
  </picture>
</p>

<h1 align="center">Mailwoman</h1>

<p align="center"><strong>محلّل عناوين بريدية مُعايَر ومعزَّز بالاسترجاع.</strong></p>

<p align="center">
  <a href="https://www.npmjs.com/package/mailwoman"><img alt="npm version" src="https://img.shields.io/npm/v/mailwoman?color=ff00b0&label=npm"></a>
  <a href="https://github.com/sister-software/mailwoman/actions/workflows/test.yml"><img alt="Tests" src="https://img.shields.io/github/actions/workflow/status/sister-software/mailwoman/test.yml?branch=main&label=tests"></a>
  <a href="https://www.bestpractices.dev/projects/13577"><img alt="OpenSSF Best Practices" src="https://www.bestpractices.dev/projects/13577/badge"></a>
  <img alt="license" src="https://img.shields.io/npm/l/mailwoman?color=663399">
  <img alt="node version" src="https://img.shields.io/node/v/mailwoman?color=339933">
</p>

<p align="center">
  <a href="https://mailwoman.post/demo"><strong>عرض تجريبي مباشر</strong></a> ·
  <a href="https://mailwoman.post">التوثيق والمدونة</a> ·
  <a href="https://mailwoman.post/start">البدء السريع</a>
</p>

<p align="center">
  <img src="docs/static/img/readme-terminal.svg" alt="جلسة طرفية: يحوّل npx mailwoman parse عنوانًا نصيًا حرًا إلى مكوّنات JSON مهيكلة" width="760">
</p>

يحوّل Mailwoman العناوين البريدية المكتوبة بنص حر إلى مكوّنات مهيكلة (رقم المبنى، الشارع، البلدة أو المدينة، المنطقة، الرمز البريدي، الدولة) ويطابقها مع إحداثيات جغرافية عبر معجم أماكن مفتوح. يعتمد على مُرمّز محوّلات صغير (نحو 30 مليون مُعامل) يجري تصنيفًا للرموز وفق مخطط BIO عبر 33 وسمًا. هو **ليس** نموذجًا لغويًا كبيرًا (LLM)، ولا يحتوي أي جزء منه على توليد نصي؛ بل ينفّذ تعرّفًا تقليديًا على الكيانات، وهو منهج مناسب للنصوص القصيرة المهيكلة.

يعمل في Node.js والمتصفح دون الحاجة إلى Elasticsearch أو تثبيت libpostal بحجم عدة غيغابايت. يبلغ حجم النموذج نحو 30 ميغابايت، ويستخرج الإحداثيات من معجم أماكن مبني على SQLite بأدق مستوى متاح: المنطقة الإدارية، أو الرمز البريدي، أو الشارع، أو سطح المبنى (السجلات الوطنية الأمريكية والفرنسية).

```sh
npx mailwoman parse "1600 Amphitheatre Parkway, Mountain View, CA 94043"
```

## التثبيت

```sh npm2yarn
npm install mailwoman
```

يثبّت هذا الأمر أداة سطر الأوامر، وبيئة التشغيل العصبية، وأوزان نموذج الإنجليزية الأمريكية. للعناوين الفرنسية، أضف `@mailwoman/neural-weights-fr-fr`. ولتحليل الإحداثيات الجغرافية، أضف `@mailwoman/resolver-wof-sqlite`.

> [!IMPORTANT]
> يتطلب Node.js ≥ 24.18.0.

## واجهة سطر الأوامر (CLI)

```sh
# Parse an address into components
mailwoman parse "350 5th Ave, New York, NY 10118"

# Other output formats
mailwoman parse "350 5th Ave, New York, NY 10118" --format tuple   # or: xml, outline

# Resolve components to a Who's On First place + coordinate (needs a gazetteer DB)
mailwoman parse "350 5th Ave, New York, NY 10118" --resolve --resolve-db ./wof.sqlite

# Geocode (admin/postcode coordinate)
mailwoman geocode "1600 Amphitheatre Pkwy, Mountain View, CA 94043"
```

## المكتبة البرمجية

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser()

const { tree } = await parser.parse("1600 Amphitheatre Parkway, Mountain View, CA 94043")
console.log(decodeAsJSON(tree))
// { region: "CA", locality: "Mountain View", street: "Amphitheatre",
//   house_number: "1600", street_suffix: "Parkway", postcode: "94043" }
```

يوضح [ملف README لحزمة `mailwoman`](./packages/mailwoman/README.md) استخدام المكتبة وأداة سطر الأوامر. ويعرض دليل [أول عملية تحليل](https://mailwoman.post/start) مثالًا تنفيذيًا، بينما يسرد [مرجع المكتبة](https://mailwoman.post/reference/library) الواجهات المنشورة.

## خوادم بديلة جاهزة للتشغيل الفوري

إذا كنت تشغّل بالفعل منظومة ترميز جغرافي، فتتوفر ثلاثة خوادم HTTP تتحدث تنسيقات البروتوكول نفسها التي تستخدمها تطبيقاتك اليوم، دون الحاجة إلى PostgreSQL أو Elasticsearch أو استيراد عبر `osm2pgsql`:

| الحزمة                                         | البروتوكول المدعوم                                       | أمر التشغيل                      |
| ---------------------------------------------- | -------------------------------------------------------- | -------------------------------- |
| [`@mailwoman/nominatim`](./packages/nominatim) | Nominatim — `/search`، `/reverse`، `/status`             | `npx @mailwoman/nominatim serve` |
| [`@mailwoman/photon`](./packages/photon)       | الإكمال التلقائي Photon — `/api`، `/reverse` (GeoJSON)    | `npx @mailwoman/photon serve`    |
| [`@mailwoman/libpostal`](./packages/libpostal) | libpostal — `/parse`، `/expand` (لا يحتاج إلى معجم أماكن) | `npx @mailwoman/libpostal serve` |

وجّه عميل `Nominatim(domain="localhost:8080")` في geopy نحو الخادم الأول، وسيواصل الترميز الجغرافي الأمامي والعكسي العمل بسلاسة. تعيد الواجهة البرمجية كتلة `annotations` بنمط OpenCage تضم المنطقة الزمنية IANA، ورمز UN/LOCODE، ورموز الاتحاد الأوروبي NUTS، وتنسيقات الإحداثيات، وأوقات الشروق والغروب، والعملة. وتتولى [`@mailwoman/annotations`](./annotations) تركيب هذه الكتلة. كما تتوفر نقطة نهاية مستضافة متوافقة مع Photon للتجربة والتقييم:

```sh
curl "https://photon.mailwoman.post/api?q=berlin&limit=3"
```

تُشحن مواصفات OpenAPI 3.1 للخوادم الثلاثة داخل كل حزمة وعلى [mailwoman.post/openapi](https://mailwoman.post/openapi/photon.yaml).

## مقارنة بين الأنظمة

يقارن هذا الجدول ما يتطلبه تشغيل كل نظام، ولا يقارن الدقة. بدأ Mailwoman كتفرّع من Pelias Parser، ويوفّر بدائل متوافقة على مستوى البروتوكول للأنظمة الثلاثة الأخرى.

|                                                 | Mailwoman                     | libpostal          | Nominatim                   | Photon                        |
| ----------------------------------------------- | ----------------------------- | ------------------ | --------------------------- | ----------------------------- |
| المتطلبات والبصمة                               | نموذج ~30 MB + معجم SQLite    | ملف بيانات بعدة GB | PostgreSQL + استيراد planet | فهرس Elasticsearch/OpenSearch |
| التشغيل في المتصفح                              | نعم (WebGPU / WASM)           | لا                  | لا                           | لا                             |
| التحليل ← مكوّنات موسومة                         | نعم، مع درجات ثقة مُعايَرة      | نعم                | —                           | —                             |
| الترميز الجغرافي الأمامي والعكسي                 | نعم (معجم Who's On First)     | لا (تحليل فقط)      | نعم                         | نعم                           |
| الإكمال التلقائي أثناء الكتابة                   | نعم (واجهة متوافقة مع Photon) | لا                  | لا                           | نعم                           |
| التعليقات الإثرائية (المنطقة الزمنية، العملة، …) | نعم، كتلة بنمط OpenCage       | لا                  | لا                           | لا                             |

## آلية العمل

ينقسم العمل إلى جزأين:

- **يتعلم النموذج القواعد البنيوية.** يُدرَّب مُصنِّف تسلسلات من الصفر على مجموعة متنوعة من العناوين الحقيقية والاصطناعية لتحديد المقطع الذي يمثل الشارع أو البلدة أو الرمز البريدي.
- **يزوّد المعجم النظامَ بالمعرفة المكانية.** تعمل قاعدة بيانات Who's On First المتتبّعة المصدر على ربط المكوّنات المحلَّلة بأماكن وإحداثيات حقيقية.

تصل معرفة المعجم إلى النموذج أثناء الاستدلال بصفتها _خصائص إدخال مرنة_ (مراسٍ إرشادية)، فهي تساعد النموذج في اتخاذ قراره ولا تفرضه عليه أبدًا. وإذا كنت تعرف أسلوب RAG في عالم النماذج اللغوية الكبيرة، فهذا هو RAG لتصنيف الرموز. أما أرقام الثقة التي يعيدها المحلّل فهي احتمالات مُعايَرة: فعندما يعيد القيمة `0.88`، فإنه يكون مصيبًا في نحو 88% من الحالات.

للمزيد من التفاصيل، اقرأ [ما هو Mailwoman](https://mailwoman.post/product).

## تغطية المناطق واللغات

لا تظهر أي منطقة هنا إلا إذا كانت مدعومة بتقييم مُقاس بالإحداثيات الجغرافية.

| المستوى                              | المناطق                                                | ما يدعم الادعاء                                                                                                        |
| ------------------------------------ | ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| **1 — من الدرجة الأولى، بحدود مُلزِمة** | US, FR                                                 | تمنع حدود التقييم لكل وسم أي إصدار دون المستوى. لوحة إحداثيات FR‏ (n=3000): نسبة تطابق 100%، وresolved-p90 يبلغ 6.6 km |
| **2 — مُدرَّب + لوحة إحداثيات**         | IT, PT, PL, AT, CZ, DE, AU, BE, ES, NL, CH, HR, DK, FI | لوحات إحداثيات لكل منطقة (n=1000 لكل منها)، وresolved-p90 ≤ 10 km عبر المجموعة، وNL resolved-p50 يبلغ 0.05 km         |
| **3 — مُدرَّب، قياس محدود**             | NO, SE                                                 | تتوفر لوحات إحداثيات، ولا تزال أنماط الأخطاء المتبقية قيد المراجعة.                                                     |

يغطي [العرض التجريبي في المتصفح](https://mailwoman.post/demo) المناطق نفسها. وتوجد القياسات التفصيلية لكل دولة في [إعلان النطاق](./docs/engineering/SCOPE.mdx) و[تقارير التقييم](./docs/records/evals/).

## نقاط الاهتمام والاستعلامات المكانية للوكلاء

ليس كل استعلام عنوانًا بريديًا. فالبحث عن «مطاعم صينية في لندن» هو بحث في نطاق جغرافي، والسؤال «أي الدول الأوروبية تضم أكبر عدد من المطاعم الصينية للفرد؟» هو تجميع مكاني مقارن. يحلّ Mailwoman عمليات البحث عن الأماكن الفردية عبر `poi.db` (طبقة مكانية محكمة لبيانات Overture Places)، ويجيب عن تصنيفات المدن والمناطق والدول عبر `poi-rollups.db` (يُبنى بجانب `poi.db` عبر الأمر `mailwoman gazetteer build poi rollups`). أما الفئات التي تفتقر إلى مصدر مرخّص بترخيص متساهل، مثل صنابير إطفاء الحريق وصناديق البريد، فيمتنع النظام عمدًا عن الإجابة فيها بدلًا من إرجاع نتيجة فارغة توحي بأنها إجابة.

تكشف حزمة [`@mailwoman/mcp`](./packages/mcp) عن سبع أدوات افتراضية للقراءة فقط عبر stdio لـ Codex CLI وClaude Code وعملاء MCP الآخرين: `mailwoman_parse` و`mailwoman_geocode` و`mailwoman_places_in_bbox` و`mailwoman_poi_search` و`mailwoman_poi_aggregate` و`mailwoman_overpass_export` و`mailwoman_layer_manifest`. وتقدّم أداة `mailwoman_poi_aggregate` حدودًا دنيا مرصودة للأعداد على أساس `source_present`، ومقامات سكانية معيارية من Who's On First، وحصة الفئة مقارنة بنظيراتها (`chinese_restaurant / restaurant`)، وبيانات وصفية صريحة للانتماء العابر للقارات، وفرضيات استدلالية مهيكلة (`fact`، `deduction`، `estimate`، `hypothesis`) كلما كان تفاوت التغطية أو دقة التصنيف قد يشوّه الترتيب.

```sh
# Search individual venues in or near a place
mailwoman poi "gas station near Springfield, IL" --db poi.db

# List administrative places intersecting a WGS-84 bounding box
mailwoman places --bbox=-0.2,51.45,0.05,51.55 --depth locality --format text

# Build the sealed poi-rollups.db sidecar for multi-city and multi-country rankings
mailwoman gazetteer build poi rollups
```

اطّلع على [دليل إعداد MCP](https://mailwoman.post/guides/use-mcp)، و[دليل ترتيب وتجميع نقاط الاهتمام](https://mailwoman.post/guides/aggregate-pois)، و[دليل استخراج الأماكن داخل مربع الإحاطة](https://mailwoman.post/guides/find-places-in-bbox).

## ما وراء التحليل والترميز الجغرافي

تُعد `mailwoman` نقطة الدخول الرئيسية إلى مجموعة أدوات `@mailwoman/*`. وتغطي الحزم الإضافية الوظائف التالية:

| الحزمة                                                | الوظيفة                                                                                    |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| [`@mailwoman/match`](./match)                         | مطابقة سجلات تعتمد على الترميز الجغرافي أولًا: تجميع مبدئي ← تقييم ← عنقدة (Fellegi-Sunter)   |
| [`@mailwoman/entity-resolution`](./entity-resolution) | توحيد سجلات العناوين غير المنتظمة إلى كيانات مرمّزة جغرافيًا وتصدير GeoJSON                   |
| [`@mailwoman/address-id`](./address-id)               | مفتاح أساسي مستقر للعناوين (`<state>.<H3-cell>.<hash>`) للربط وإزالة التكرار               |
| [`@mailwoman/annotations`](./annotations)             | مُركّب التعليقات الإثرائية بنمط OpenCage المستخدم في الخوادم البديلة                          |
| [`@mailwoman/timezone-lookup`](./timezone-lookup)     | إحداثية ← منطقة زمنية IANA (تقاطع نقطة داخل مضلع عبر `node:sqlite`)                        |
| [`@mailwoman/un-locode-lookup`](./un-locode-lookup)   | مكان ← رموز المواقع التجارية UN/LOCODE                                                     |
| [`@mailwoman/nuts-lookup`](./nuts-lookup)             | إحداثية في الاتحاد الأوروبي ← مناطق NUTS الإحصائية                                            |
| [`@mailwoman/codex`](./codex)                         | مُنسّق عناوين بريدية (مكوّنات ← نص منسّق حسب الدولة) مع البيانات المرجعية الداعمة له           |
| [`@mailwoman/mcp`](./packages/mcp)                    | خادم MCP يتيح التحليل والترميز الجغرافي والبحث في نقاط الاهتمام وتصدير OverpassQL عبر stdio |
| [`@mailwoman/poi-taxonomy`](./poi-taxonomy)           | معجم الفئات الكامن خلف اكتشاف استعلامات نقاط الاهتمام: لقطة تصنيف Overture وجدول المرادفات   |

## الترخيص

يُوزَّع Mailwoman بترخيص مزدوج:

- **[AGPL-3.0-only](https://www.gnu.org/licenses/AGPL-3.0.html)** للاستخدام مفتوح المصدر. يجوز لك استخدام البرنامج وتعديله وإعادة توزيعه، لكن يجب عليك مشاركة تعديلاتك، ومشاركة الشيفرة المصدرية عند تقديمه كخدمة شبكية.
- **ترخيص تجاري** للاستخدام مغلق المصدر أو التجاري دون التزام مشاركة المصدر المنصوص عليه في AGPL. للتواصل: `hello@sister.software`.

تُنشَر ملاحظات الإصدارات على [صفحة إصدارات GitHub](https://github.com/sister-software/mailwoman/releases). وتستضيف منصة [openCode](https://gitlab.opencode.de/sister-software/mailwoman) مرآة رسمية للشيفرة المصدرية داخل الاتحاد الأوروبي، كما تُنشَر أوزان النماذج المدرّبة مسبقًا على [Hugging Face](https://huggingface.co/sister-software). أُدرج Mailwoman أيضًا في [دليل البرمجيات مفتوحة المصدر الأوروبي Interoperable Europe](https://interoperable-europe.ec.europa.eu/eu-oss-catalogue/solutions/mailwoman) وموثّق على [ويكي OpenStreetMap](https://wiki.openstreetmap.org/wiki/Mailwoman).

توضح [سياسة الخصوصية](https://mailwoman.post/privacy) ما نجمعه وما لا نجمعه. ويمكن للممولين والرعاة قراءة ملف [funding.json](https://mailwoman.post/funding.json) القابل للقراءة آليًا. راجع [إرشادات المجتمع](https://mailwoman.post/community-guidelines) و[إرشادات استخراج البيانات](https://mailwoman.post/data-extraction-guidelines) و[إزالة المحتوى لحقوق النشر](https://mailwoman.post/copyright-takedown) و[إزالة البيانات](https://mailwoman.post/data-takedown) للاطلاع على سياسات الحوكمة وإجراءات الإزالة. وللإبلاغ عن الثغرات الأمنية بشكل خاص، اتبع الإرشادات في [`SECURITY.md`](./SECURITY.md).

تبقى أجزاء Mailwoman المشتقة من [Pelias Parser](https://github.com/pelias/parser) خاضعة لترخيص MIT، كما يضمّ Mailwoman بيانات أطراف ثالثة وفق شروطها الخاصة. راجع [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md) للاطلاع على القائمة الكاملة للإسنادات.

---

## تطوير Mailwoman

> [!NOTE]
> **هذا القسم مخصّص للعمل _على_ تطوير Mailwoman داخل هذا المستودع.** إذا كنت تريد _استخدام_ Mailwoman فقط، فإن الحزم المنشورة أعلاه هي كل ما تحتاج إليه؛ ولا يلزمك استنساخ المستودع أو بناء أي شيء أو متابعة القراءة.

Mailwoman مستودع أحادي (monorepo) يدار عبر Yarn 4: حزمة جذرية واحدة (`mailwoman`) إلى جانب مساحات العمل ذات النطاق `@mailwoman/*` التي تكوّنه. ابدأ بملف [`AGENTS.md`](./AGENTS.md) للحصول على خريطة التوجيه (مساحات العمل، وما ينبغي قراءته لاحقًا، ومسار النشر)، وراجع [`docs/records/plan/`](./docs/records/plan/) للاطلاع على سجل التصميم.

```sh
git clone https://github.com/sister-software/mailwoman.git
cd mailwoman
yarn install
yarn compile        # tsc -b across all workspaces
yarn test           # vitest (runs from source, no precompile)
```

### محرّك القواعد القديم

بدأ Mailwoman كتفرّع بلغة TypeScript من [Pelias Parser](https://github.com/pelias/parser)، وهو محرّك قائم على القواعد يتألف من مقطّع نصي، ومجموعة مصنّفات قواميس وأنماط، وحلّال `ExclusiveCartesianSolver` يحصي الحلول المتسقة. ومع نضج مُصنِّف التسلسلات العصبي ليصبح مسار التحليل الأساسي، أُحيل محرّك القواعد إلى التقاعد، وأزاله الإصدار v7.0.0 من الشجرة البرمجية (`@mailwoman/classifiers` وتنفيذ `@mailwoman/core/{solver,classification}`). وآخر إصدار مستقل له هو الإصدار المجمّد `@mailwoman/classifiers@6.x`. ويستخدم مستهلكو الحزمة المنشورة المسار العصبي فقط.

### المساهمة

انسخ المستودع (Fork) وافتح طلب سحب (Pull Request) نحو الفرع `main` من فرع ميزة مستقل، مع تضمين اختبارات وحدة. وتجد دليل عمل النماذج (التقييمات المطلوب اجتيازها وكيفية إضافة مجموعة فرعية لبيانات التدريب) في [`docs/engineering/CONTRIBUTING_MODEL_WORK.mdx`](./docs/engineering/CONTRIBUTING_MODEL_WORK.mdx).

## شكر وتقدير

يقوم هذا المشروع على جهود مجتمع Pelias، وOpenStreetMap، وWho's On First، وOpenAddresses، والمنظومة الأوسع للبيانات الجغرافية المفتوحة. راجع [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md).

</div>
