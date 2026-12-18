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

# @mailwoman/libpostal

شغّل واجهة برمجة تطبيقات HTTP لنقطتي `/parse` و`/expand` متوافقة مع libpostal فوق محلّل العناوين العصبي في Mailwoman دون الحاجة إلى سلسلة أدوات C أو بناء أصلي لـ `libpostal` أو معجم أماكن.

شغّل الخادم بأمر واحد ووجّه عملاء HTTP الحاليين لـ `libpostal` إليه مباشرة.

## البدء السريع

```sh
npx @mailwoman/libpostal serve --port 8081
```

```sh
curl -s "http://localhost:8081/parse?query=1600+Pennsylvania+Ave+NW,+Washington+DC+20500"
# [
#   {"label":"house_number","value":"1600"},
#   {"label":"road","value":"Pennsylvania Ave NW"},
#   {"label":"city","value":"Washington"},
#   {"label":"state","value":"DC"},
#   {"label":"postcode","value":"20500"}
# ]
```

أو ثبّته في مشروع Node.js:

```sh
npm install @mailwoman/libpostal @mailwoman/api-kit
```

## نقاط النهاية

| نقطة النهاية    | المقابل في libpostal                                     |
| --------------- | -------------------------------------------------------- |
| `/`             | صفحة HTML رئيسية تتضمّن فهرس نقاط النهاية وأمثلة          |
| `/parse`        | `parse_address` — أزواج مرتّبة بصيغة `[{ label, value }]` |
| `/expand`       | `expand_address` — صيغ موحّدة حتمية                       |
| `/openapi.json` | مستند OpenAPI 3.1 حي                                     |

تقبل كلتا نقطتي `/parse` و`/expand` سلاسل استعلام `GET` ونصوص JSON عبر `POST`. تحوّل `/parse` تسميات `ComponentTag` الخاصة بـ Mailwoman إلى تسميات libpostal (`street` → `road`، و`locality` → `city`، و`region` → `state`، …) عبر `COMPONENT_TO_LIBPOSTAL`.

توحيد العناوين في Mailwoman حتمي، لذلك تُعيد `/expand` المُدخل الأصلي إلى جانب صيغه الموحّدة والموسّعة الاختصارات بدلًا من الفرضيات الاحتمالية متعددة الصيغ في libpostal.

## التضمين في خادمك الخاص

تُعيد `createLibpostalApp` تطبيق Hono يعتمد على معيار الويب `fetch` جاهزًا للعمل على Node.js أو Cloudflare Workers أو Deno أو Bun:

```ts
import { serveNode } from "@mailwoman/api-kit"
import { createLibpostalApp, type LibpostalEngine } from "@mailwoman/libpostal"

const engine: LibpostalEngine = {
	async parse(query) {
		/* return [{ classification, value }] from your parser */
	},
}

const app = createLibpostalApp(engine)
serveNode({ fetch: app.fetch, port: 8081, hostname: "0.0.0.0" })
```

تكون إعدادات CORS المفتوحة (`Access-Control-Allow-Origin: *`) مفعّلة افتراضيًا لعملاء المتصفح. عطّلها باستخدام `--no-cors` (أو `createLibpostalApp(engine, { cors: false })`) عندما يتولى وكيل عكسي إدارة CORS.

## مصدر البيانات

نظرًا لأن libpostal يُعيد نتائج التحليل والتوسيع دون إحداثيات، فإن `@mailwoman/libpostal` لا يقرأ طبقات نقاط العناوين ولا يقدّم أي بيانات من OpenStreetMap. لواجهات الترميز الجغرافي المزوّدة بحقول المصدر والإسناد، راجع [مرجع واجهات HTTP](https://mailwoman.post/reference/http).

## الترخيص

ترخيص مزدوج بموجب `AGPL-3.0-only OR LicenseRef-Commercial`. يُعفي الترخيص التجاري من التزامات مشاركة الشيفرة المصدرية في AGPL — راجع [mailwoman.post/license](https://mailwoman.post/license).

</div>
