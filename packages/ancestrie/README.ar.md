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

# @mailwoman/ancestrie

اختم شجرة إكمال تلقائي للرموز مرتّبة حسب الأولوية مع كامل التسلسل الهرمي للأب والابن في ملف ثنائي واحد مضغوط. عملية اجتياز بادئة واحدة تُعيد التكملات المرتّبة، والأسماء المستعارة، والحمولات، وسلسلة الاحتواء الكاملة في Node أو المتصفح، دون أي اعتماديات وقت تشغيل ودون خادم.

## التثبيت

```sh
npm install @mailwoman/ancestrie
```

## البداية السريعة

أنشئ واختم ملفًا ثنائيًا في أي بيئة — لا يحتوي الباني على أي استيرادات خاصة بـ Node:

```ts
import { Ancestrie, AncestrieBuilder, autocomplete } from "@mailwoman/ancestrie"

const normalizeToken = (t: string) => t.toLowerCase()
const builder = new AncestrieBuilder({ normalizeToken })

builder.add({ tokens: ["united", "states"], id: 100, parentIDs: [], rank: 0.99 })
builder.add({ tokens: ["new", "york"], id: 10, parentIDs: [100], rank: 0.95 })
builder.add({ tokens: ["new", "york"], id: 11, parentIDs: [10], rank: 0.9, payload: { kind: "city" } })
builder.add({ tokens: ["nyc"], id: 11, parentIDs: [10], rank: 0.9, payload: { kind: "city" } })

const bytes = builder.seal({ metadata: { builtAt: new Date().toISOString() } })
const trie = Ancestrie.from(bytes)

const { suggestions } = autocomplete(trie, ["new", "yor"], { dedupe: true, normalizeToken })
// suggestions[0]: { id: 11, rank: 0.9, chain: [10, 100], payload: { kind: "city" }, … }
```

## استعلامات التسلسل الهرمي

عند الختم، يخصّص `AncestrieBuilder` تسميات فترات بالترتيب المسبق والترتيب اللاحق عبر الأب الأساسي لكل إدخال (`parentIDs[0]`)، مع الحفاظ على قائمة `parentIDs` الكاملة كما هي حرفيًا. تعمل فحوصات الاحتواء بزمن O(1) وتقرأ عمليات مسح الأبناء نطاقًا متجاورًا:

```ts
trie.walk(["new", "york"]) // { stateID, accepted: true, depth: 2 }
trie.ancestorsOf(11) // [10, 100] (nearest parent first)
trie.contains(100, 11) // true
trie.descendantsOf(10) // [11]
```

## أبرز المزايا

- **جاهز للمتصفح والحافة (Edge)** — يُحمّل مباشرة من `fetch(...).then((r) => r.arrayBuffer())` عبر `DataView`.
- **مستقل عن المجال** — استخدم رموزك الخاصة ومعرّفاتك وحمولات JSON ودالة `normalizeToken` الخاصة بك.
- **بناء حتمي** — ينتج `seal()` ملفات `ANCT` ثنائية متطابقة بايتًا ببايت بغض النظر عن ترتيب الإدخال.
- **توسّع متوازن** — يتعامل `autocomplete()` مع الرموز الكاملة والرمز الأخير الجزئي في تمريرة واحدة، مع تقييد التوسّع لكل فرع حتى لا تزاحم الأشجار الفرعية الكثيفة الفروع الشقيقة الأعلى ترتيبًا.

## الترخيص

ترخيص مزدوج بموجب `AGPL-3.0-only OR LicenseRef-Commercial`. يُعفي الترخيص التجاري من التزامات مشاركة الشيفرة المصدرية في AGPL — راجع [mailwoman.post/license](https://mailwoman.post/license).

</div>
