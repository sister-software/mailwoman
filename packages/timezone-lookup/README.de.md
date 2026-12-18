<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-1d40bc?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/timezone-lookup

Löst jede beliebige geografische Breite und Länge offline auf dem Server in die zugehörige IANA-Zeitzonenkennung und den aktuellen UTC-Versatz auf. Führt schnelle, über Bounding-Boxes vorgefilterte Point-in-Polygon-Abfragen auf `node:sqlite` aus, berechnet den Versatz über natives `Intl` ohne tz-Datenbank-Abhängigkeit und lässt sich direkt in [`@mailwoman/annotations`](https://www.npmjs.com/package/@mailwoman/annotations) einbinden.

## Installation

```sh
npm install @mailwoman/timezone-lookup
```

## Schnellstart

Erstellen Sie eine SQLite-Datenbank aus einer GeoJSON-Veröffentlichung von [timezone-boundary-builder](https://github.com/evansiroky/timezone-boundary-builder) und fragen Sie sie anschließend über die CLI oder Node ab:

```sh
npx @mailwoman/timezone-lookup build --geojson combined-with-oceans.json --out timezone.db
npx @mailwoman/timezone-lookup --db timezone.db -- 40.7128 -74.0060
# {"timezone":"America/New_York","offsetSec":-18000}
```

```ts
import { TimezoneLookup, makeTimezoneAnnotator, offsetSecForTimezone } from "@mailwoman/timezone-lookup"

using lookup = new TimezoneLookup({ databasePath: "timezone.db" })
const tz = lookup.explore(35.6762, 139.6503) // "Asia/Tokyo"
const offsetSec = tz ? offsetSecForTimezone(tz) : null // 32400

const annotator = makeTimezoneAnnotator(lookup)
```

## Datenherkunft

Erstellt aus Polygonen von [timezone-boundary-builder](https://github.com/evansiroky/timezone-boundary-builder) (ODbL). Für jede erstellte Zeitzonen-Datenbank, die Sie weiterverbreiten, gelten die Namensnennungs- und Share-Alike-Bedingungen.

## Lizenz

Dual-lizenziert unter `AGPL-3.0-only OR LicenseRef-Commercial`. Eine kommerzielle Lizenz entfällt die AGPL-Pflicht zur Offenlegung des Quellcodes — siehe [mailwoman.post/license](https://mailwoman.post/license).
