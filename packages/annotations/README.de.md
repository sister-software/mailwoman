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

# @mailwoman/annotations

Reichern Sie jede geokodierte Koordinate mit Zeitzonen, UN/LOCODE, NUTS-Regionen, Koordinatenformaten (DMS, MGRS, Geohash, Maidenhead, Web Mercator), Währung, Ländervorwahlen und Sonnenzeiten an — und serialisieren Sie das Ergebnis einmalig in natives camelCase, OpenCage-kompatibles JSON oder schema.org-`Place`-JSON-LD.

## Installation

```sh
npm install @mailwoman/annotations
```

## Schnellstart

```ts
import { composeAnnotators, toOpenCage, toSchemaOrg, type Annotator } from "@mailwoman/annotations"

const flagAnnotator: Annotator = ({ countryCode }) => (countryCode === "US" ? { flag: "🇺🇸" } : {})

const annotate = composeAnnotators([flagAnnotator])
const set = await annotate({ lat: 38.8977, lon: -77.0365, countryCode: "US" })

toOpenCage(set) // { flag: "🇺🇸" }
toSchemaOrg({
	lat: 38.8977,
	lon: -77.0365,
	streetAddress: "1600 Pennsylvania Ave NW",
	locality: "Washington",
	region: "DC",
	postalCode: "20500",
	countryCode: "US",
})
```

## Funktionsweise

Jeder Anreicherungs-Provider implementiert die `Annotator`-Signatur `(input: AnnotatorInput) => Partial<AnnotationSet>` und gibt ausschließlich die eigenen Felder zurück. `composeAnnotators()` führt alle Annotatoren parallel aus, führt ihre Ergebnisse auf `emptyAnnotationSet()` zusammen und isoliert Fehler, sodass ein fehlgeschlagener Provider niemals die gesamte Antwort unterbricht.

Fertige Annotatoren sind als eigenständige Pakete verfügbar:

- [`@mailwoman/timezone-lookup`](https://www.npmjs.com/package/@mailwoman/timezone-lookup) — IANA-Zeitzone und UTC-Versatz
- [`@mailwoman/nuts-lookup`](https://www.npmjs.com/package/@mailwoman/nuts-lookup) — statistische EU-NUTS-Regionscodes
- [`@mailwoman/un-locode-lookup`](https://www.npmjs.com/package/@mailwoman/un-locode-lookup) — UN/LOCODE-Handels- und Transportcodes
- [`@mailwoman/spatial`](https://www.npmjs.com/package/@mailwoman/spatial) und [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex) — Koordinatenprojektionen und Länder-Referenzmetadaten

## Lizenz

Dual-lizenziert unter `AGPL-3.0-only OR LicenseRef-Commercial`. Eine kommerzielle Lizenz entfällt die AGPL-Pflicht zur Offenlegung des Quellcodes — siehe [mailwoman.post/license](https://mailwoman.post/license).
