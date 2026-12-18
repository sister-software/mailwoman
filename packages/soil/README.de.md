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

# @mailwoman/soil

Abfrage von USDA-NRCS-SSURGO-Boden-Nutzungsfähigkeitsverteilungen an beliebigen US-Koordinaten. Dieses Paket bietet einen H3-indizierten SQLite-Reader und die Build-Pipeline für `soil.db` unter Beibehaltung von Mehrkomponenten-Bodenmischungen, Erhebungsdaten und expliziten Abwesenheitszuständen.

## Installation

```sh
npm install @mailwoman/soil
```

Erfordert Node.js `^24.22.3 || >=26.13.1`.

## Schnellstart

```ts
import { SoilCapabilityLookup } from "@mailwoman/soil"

using lookup = new SoilCapabilityLookup({
	databasePath: "/path/to/soil.db",
})

const reading = lookup.lookup(41.5868, -93.625)

if (reading.kind === "designated" && reading.distribution) {
	console.log(reading.distribution.topClass, reading.distribution.topClassShare, reading.distribution.classShares)
	console.log(reading.surveyArea?.areaSymbol, reading.surveyArea?.saverest, reading.surveyArea?.surveySourceDate)
}
```

## Funktionen

- **Flächengewichtete Fähigkeitsverteilungen:** Die meisten SSURGO-Kartierungseinheiten enthalten mehrere Bodenkomponenten. Jede H3-Zelle der Auflösung 9 speichert `classShares`, `topClass`, `topClassShare`, `otherShare` und `mappedShare`, sodass Aufrufer stets sehen, welcher Anteil einer Zelle die führende Klasse trägt.
- **Fünf unterschiedliche Lesezustände:** Trennt Flächen, die als für den Anbau ungeeignet eingestuft sind (Klasse `"8"` in `classShares`), von `unratedShare`, `notRateableShare` (Wasser und Fels), `noDataShare` (`NOTCOM`/`NOTPUB`) und `unknown` außerhalb der kartierten Abdeckung.
- **Zweistufige Erhebungs-Provenienz:** Erfasst pro Erhebungsgebiet sowohl das jährliche tabellarische Aktualisierungsdatum des NRCS (`saverest`) als auch das zugrunde liegende Felderhebungsdatum (`surveySourceDate`), den Titel und die Kartierungsmaßstäbe.
- **Unverändertes konditionales Ackerland-Vokabular:** Bewahrt NRCS-Ackerland-Zeichenketten im Original zusammen mit `FarmlandScope` (`farmlandScope`), um national definiertes erstklassiges Ackerland von bundesstaatlichen und lokalen Ausweisungen zu unterscheiden.
- **Explizite Produktgrenzen:** Jedes Ergebnis enthält die reinen Planungshinweise des NRCS in `reading.limits`, da SSURGO-Daten keine Bodenuntersuchung vor Ort ersetzen.

## Datenbank erstellen

Erstellen und verifizieren Sie ein Erhebungsgebiet oder einen gesamten Bundesstaat gegen USDA Soil Data Access mit der [`mailwoman`](https://www.npmjs.com/package/mailwoman)-CLI:

```sh
# Build and verify one county survey area
mailwoman gazetteer build soil --area IA153 --verify

# Build and verify an entire state
mailwoman gazetteer build soil --region IA --verify
```

## Quellenangabe

Bodenerhebungsdaten sind öffentliche Informationen des U.S. Department of Agriculture, Natural Resources Conservation Service (USDA NRCS SSURGO). Jede erstellte Datenbank speichert die von der Behörde verlangte Quellenangabe in `layer_manifest.attribution`:

> U.S. Department of Agriculture, Natural Resources Conservation Service.

## Lizenz

Doppellizenziert unter `AGPL-3.0-only OR LicenseRef-Commercial`. Eine kommerzielle Lizenz hebt die AGPL-Quelltext-Weitergabepflichten auf — siehe [mailwoman.post/license](https://mailwoman.post/license).
