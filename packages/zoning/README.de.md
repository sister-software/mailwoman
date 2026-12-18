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

# @mailwoman/zoning

Abfrage der verabschiedeten Flächennutzungspläne der irischen Kommunalbehörden an beliebigen Koordinaten. Dieses Paket bietet einen H3-indizierten SQLite-Reader und eine lokale Build-Pipeline für `zoning-ireland.db` und liefert den wörtlichen gesetzlichen Zonencode jeder Behörde, die nationale Generalised-Zoning-Type-Zuordnung, Plan-Metadaten und das Gültigkeitsfenster zurück.

## Installation

```sh
npm install @mailwoman/zoning
```

Erfordert Node.js `^24.22.3 || >=26.13.1`.

## Schnellstart

```ts
import { ZoningLookup } from "@mailwoman/zoning"

using lookup = new ZoningLookup({
	databasePath: "/path/to/zoning-ireland.db",
})

const reading = lookup.lookup(53.3498, -6.2603)

if (reading.kind === "designated") {
	for (const zone of reading.designations) {
		console.log(zone.jurisdiction.name, zone.localCode, zone.crosswalk?.code, zone.plan.validTo)
	}
}
```

## Funktionen

- **Reine Präsenz-Ergebnisse (`designated` vs. `unknown`):** Gibt `designated` zurück, wenn ein oder mehrere Polygone verabschiedeter Pläne den Punkt enthalten, und andernfalls `unknown`. Ein fehlendes Polygon behauptet niemals, dass eine Fläche unzoniert ist. Nur ein explizit als unzoniert ausgewiesenes Polygon setzt `unzoned: true`.
- **Wörtliche lokale Codes plus polygonbezogene Zuordnungen:** Bewahrt den gesetzlichen `localCode` jeder Kommunalbehörde neben dem nationalen generischen `IE-GZT`-Code (`crosswalk`), da ein lokaler Code über verschiedene Polygone hinweg mehreren generischen Typen entsprechen kann.
- **Vollständige Plan-Metadaten und Überlagerungen:** Gibt jedes überlappende Polygon zurück, wenn ein Local Area Plan einen Development Plan überlagert, zusammen mit `plan.level` (`DP`, `LAP`, `SDZ`), `validFrom`, `validTo` und `currentPlan`.
- **Abdeckung in ganz Irland:** Umfasst 30 der 31 Kommunalbehörden der Republik Irland aus dem nationalen MyPlan.ie-Export (Donegal County Council ist im veröffentlichten Export nicht enthalten).

## Datenbank erstellen

Erstellen und verifizieren Sie `zoning-ireland.db` lokal mit der [`mailwoman`](https://www.npmjs.com/package/mailwoman)-CLI:

```sh
# Build the national layer from the published MyPlan.ie export
mailwoman gazetteer build zoning

# Verify against the Department's live feature service
mailwoman gazetteer build zoning --verify
```

## Datenlizenzierung und Quellenangabe

Dieses npm-Paket enthält ausschließlich Code. Erstellte `zoning-ireland.db`-Datenbanken sind **nur für den lokalen Build bestimmt** (`tier: build-local`, `license: NOASSERTION`) und werden nicht weiterverbreitet, da veröffentlichte Hinweise von MyPlan.ie und `data.gov.ie` auf Urheberrechte Dritter verweisen (`© Tailte Éireann. All rights reserved. License No. 2023/OSi_NMA_073`).

Das Department of Housing, Local Government and Heritage weist darauf hin, dass Generalised-Zoning-Types-Daten keine rechtlichen Definitionen der gesetzlichen kommunalen Flächennutzungsplanung darstellen. Überprüfen Sie verbindliche Zonengrenzen stets direkt bei der zuständigen Kommunalbehörde.

## Lizenz

Doppellizenziert unter `AGPL-3.0-only OR LicenseRef-Commercial`. Eine kommerzielle Lizenz hebt die AGPL-Quelltext-Weitergabepflichten auf — siehe [mailwoman.post/license](https://mailwoman.post/license).
