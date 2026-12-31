<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-active.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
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
