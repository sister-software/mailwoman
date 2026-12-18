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

# @mailwoman/mcp

زوّد Claude أو Codex أو Cursor أو أي وكيل متوافق مع MCP بإمكانات تحليل العناوين دون اتصال، والترميز الجغرافي، والبحث عن نقاط الاهتمام (POI)، والتجميع المكاني، والتصدير إلى OverpassQL عبر stdio.

يعمل `@mailwoman/mcp` كعملية فرعية محلية من دون أي مفاتيح API خارجية، ويُحمّل أوزان النموذج وقواعد بيانات SQLite بصورة كسولة عند أول استدعاء لأداة.

## البدء السريع

### Claude Code وClaude Desktop وCursor (`mcpServers` JSON)

```json
{
	"mcpServers": {
		"mailwoman": {
			"command": "npx",
			"args": ["-y", "@mailwoman/mcp"],
			"env": {
				"MAILWOMAN_DATA_ROOT": "/path/to/mailwoman-data"
			}
		}
	}
}
```

### Codex CLI (`~/.codex/config.toml`)

```toml
[mcp_servers.mailwoman]
command = "npx"
args = ["-y", "@mailwoman/mcp"]

[mcp_servers.mailwoman.env]
MAILWOMAN_DATA_ROOT = "/path/to/mailwoman-data"
```

أو ثبّت الحزمة عالميًا أو محليًا باستخدام npm:

```sh
npm install @mailwoman/mcp
```

نفّذ `npx -y @mailwoman/mcp --help` لاستعراض خيارات سطر الأوامر (`--poi-db` و`--poi-rollups-db` و`--telecom` و`--all-tools` و`--version`).

## الأدوات الافتراضية

تُعلن كل أداة تلميحات MCP التالية: `readOnlyHint: true` و`destructiveHint: false` و`idempotentHint: true` و`openWorldHint: false`.

| الأداة                       | الغرض                                                                      | قواعد البيانات المحلية المطلوبة                                    |
| --------------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `mailwoman_parse`           | يحلّل عنوانًا بريديًا بنص حر (أو استعلام POI عند `poi: true`)                  | لا شيء للتحليل العادي. فهرس جغرافي (Gazetteer) عند `poi: true`      |
| `mailwoman_geocode`         | يُنفّذ سلسلة الترميز الجغرافي على مستوى الشارع                               | فهرس جغرافي (`candidate.db` أو مستخرجات WOF)                       |
| `mailwoman_places_in_bbox`  | يسرد الوحدات الإدارية التي تتقاطع مع مربع إحاطة WGS-84                      | `admin-global-priority.db` (إضافةً إلى `wof-polygons*.db` اختياريًا) |
| `mailwoman_poi_search`      | يستخلص نية POI ويبحث في `poi.db` مع ترقيم صفحات بمربع إحاطة أو نطاق دائري  | فهرس جغرافي و`poi.db` (يُكتشف تلقائيًا ضمن `$MAILWOMAN_DATA_ROOT`)   |
| `mailwoman_poi_aggregate`   | يرتّب المدن أو المناطق أو الدول بحسب عدد نقاط الاهتمام والمعدل للفرد والنسبة | `poi-rollups.db` و`admin-global-priority.db`                       |
| `mailwoman_overpass_export` | يحوّل استعلام POI إلى OverpassQL محصور بالدولة دون إجراء طلب شبكي            | فهرس جغرافي لحل نقطة الارتكاز                                       |
| `mailwoman_layer_manifest`  | يقرأ بيان المصدر وملخص التغطية لقاعدة بيانات طبقة مكانية                   | المسار إلى ملف `.db`                                               |

عند وجود `poi.db` أو `poi-rollups.db` ضمن `$MAILWOMAN_DATA_ROOT/db/poi/`، يكتشفها الخادم تلقائيًا. أنشئ `poi-rollups.db` محليًا باستخدام `mailwoman gazetteer build poi rollups`.

## أدوات الاتصالات الاختيارية (`--telecom`)

مرّر `--telecom` (أو `--all-tools`) ضمن `args` لتسجيل أربع أدوات إضافية خاصة ببيانات النطاق العريض والمُبلّغين لدى لجنة الاتصالات الفيدرالية الأمريكية (FCC):

| الأداة                            | الغرض                                                                | قواعد البيانات المحلية المطلوبة                                      |
| -------------------------------- | -------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `mailwoman_bdc_filing_landscape` | يقرأ إحصاء إيداعات `bdc.db` عبر مربعات التعداد السكاني أو خلايا H3    | `bdc.db`                                                             |
| `mailwoman_plausibility_check`   | يقيّم ادعاء توفر خدمة النطاق العريض مقابل سجلات الإيداعات ونقاط الاهتمام | `bdc.db` و`poi.db` اختياريًا. فهرس جغرافي عند ترميز `address` جغرافيًا |
| `mailwoman_filer_lookup`         | يقرأ جدول مطابقة هوية مُبلّغي FCC من `filer.db`                        | `filer.db`                                                           |
| `mailwoman_filer_family`         | يقرأ الانتماء إلى المجموعات المؤسسية من `filer.db`                    | `filer.db`                                                           |

## أمثلة على الأوامر

بعد الاتصال، تجيب الوكلاء عن الأسئلة المكانية مباشرةً من قواعد بياناتك المحلية:

- `"Find all Chinese restaurants in London"` — يستدعي `mailwoman_poi_search` مع ترقيم صفحات بمربع إحاطة للمنطقة.
- `"Which cities in the UK have the most Chinese restaurants?"` — يستدعي `mailwoman_poi_aggregate` مجمّعًا حسب المدينة مع إثبات الاحتواء المضلعي.
- `"Which European countries have the most Chinese restaurants per capita?"` — يستدعي `mailwoman_poi_aggregate` باستخدام مقامات السكان من Who's On First وتشخيصات التغطية.
- `"Which administrative places intersect -0.2, 51.45, 0.05, 51.55?"` — يستدعي `mailwoman_places_in_bbox` مع نسب التغطية بالمضلع أو مربع الإحاطة.

اطّلع على [دليل MCP](https://mailwoman.post/guides/use-mcp) و[دليل تجميع نقاط الاهتمام](https://mailwoman.post/guides/aggregate-pois) للاطلاع على مخططات الأدوات الكاملة.

## الترخيص

مرخّص بترخيص مزدوج تحت `AGPL-3.0-only OR LicenseRef-Commercial`. يُلغي الترخيص التجاري التزامات مشاركة الشفرة المصدرية في AGPL — راجع [mailwoman.post/license](https://mailwoman.post/license).

</div>
