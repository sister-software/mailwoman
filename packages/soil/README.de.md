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
