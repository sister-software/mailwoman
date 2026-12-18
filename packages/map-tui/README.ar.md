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

# @mailwoman/map-tui

استكشف الخرائط المتجهية مباشرة في الطرفية — أو اعرض شبكات برايل `MapFrame` برمجيًا من أي أرشيف [PMTiles](https://protomaps.com/) محلي أو بعيد.

يفك `@mailwoman/map-tui` ترميز بلاطات Mapbox Vector Tiles، وينسّق طبقات الخريطة الأساسية المرئية، وينتج إطارات نقية لشبكة المحارف دون الكتابة مباشرة إلى `stdout`. استخدم متصفح الطرفية التفاعلي جاهزًا مباشرة أو ضمّن الإطارات داخل Ink وواجهات TUI المخصّصة.

## البدء السريع

شغّل متصفح الخرائط التفاعلي في الطرفية باستخدام أي ملف `.pmtiles` محلي أو أرشيف `https://`:

```sh
npx @mailwoman/map-tui --tiles planet.pmtiles --lat 45.5034 --lon -122.6023 --zoom 12
```

أو ثبّته كمكتبة:

```sh
npm install @mailwoman/map-tui
```

يتطلب Node.js 24+ (`^24.22.3 || >=26.13.1`).

## الاستخدام البرمجي

افتح أرشيف PMTiles محليًا أو بعيدًا باستخدام `TileSource.open`، واعرض منفذ عرض باستخدام `MapRenderer`، وحوّل `MapFrame` المُعاد إلى أسطر ANSI (أو اقرأ مخازنه المؤقتة `chars` و`colors` مباشرة):

```ts
import { frameToANSILines, MapRenderer, TileSource } from "@mailwoman/map-tui"

await using source = await TileSource.open("planet.pmtiles")
const renderer = new MapRenderer(source)

const frame = await renderer.renderFrame(
	{
		centerLon: -122.6023,
		centerLat: 45.5034,
		zoom: 12,
		columns: 80,
		rows: 24,
	},
	{
		markers: [{ lon: -122.6023, lat: 45.5034, char: "●" }],
	}
)

for (const line of frameToANSILines(frame)) {
	console.log(line)
}
```

## عناصر التحكم في المتصفح التفاعلي

تفتح واجهة سطر الأوامر على الشاشة البديلة حتى يبقى سجل التمرير في الطرفية سليمًا، وتستعيد حالة الطرفية عند الخروج.

### لوحة المفاتيح

| المفتاح              | الإجراء                      |
| -------------------- | --------------------------- |
| `←` `↑` `↓` `→`      | تحريك بمقدار ثُمن منفذ العرض |
| `h` `j` `k` `l`      | تحريك (اختصارات Vim)        |
| `+` `=` `a`          | تكبير بمقدار مستوى واحد     |
| `-` `_` `z`          | تصغير بمقدار مستوى واحد     |
| `q`, `Esc`, `Ctrl+C` | خروج                        |

### الفأرة

في الطرفيات التي تبلّغ عن أحداث الفأرة، مرّر العجلة للتكبير نحو المؤشر، واسحب للتحريك، وانقر لتوسيط منفذ العرض على خلية.

### خيارات سطر الأوامر

| الخيار                | الغرض                                                                  |
| --------------------- | ---------------------------------------------------------------------- |
| `--tiles <path\|url>` | مسار `.pmtiles` محلي أو رابط `https://` (الافتراضي: `$MAILWOMAN_TILES`) |
| `--lat <deg>`         | خط عرض المركز الأولي (الافتراضي `0`)                                     |
| `--lon <deg>`         | خط طول المركز الأولي (الافتراضي `0`)                                     |
| `--zoom <level>`      | مستوى التكبير الأولي، `0`–`24` (الافتراضي `2`)                           |
| `--help`, `-h`        | طباعة الخيارات واختصارات المفاتيح                                      |
| `--version`, `-v`     | طباعة إصدار الحزمة                                                     |

## أرشيفات البلاطات

لا تُضمّن هذه الحزمة أي بلاطات خرائط حتى تتحكم بنفسك في التغطية والاستضافة. نزّل الإصدارات اليومية العالمية أو الإقليمية من [protomaps.com/downloads](https://protomaps.com/downloads). أي أرشيف يطابق مخطط طبقات [protomaps-basemap](https://github.com/protomaps/basemaps) (`earth` و`water` و`roads` و`boundaries` و`places`، إلخ) يُعرض تلقائيًا.

## الترخيص

مرخّص ترخيصًا مزدوجًا بموجب `AGPL-3.0-only OR LicenseRef-Commercial`. يُعفي الترخيص التجاري من التزامات مشاركة الشيفرة المصدرية بموجب AGPL — راجع [mailwoman.post/license](https://mailwoman.post/license).

</div>
