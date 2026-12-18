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

# @mailwoman/coastal

Fragt das National Coastal Erosion Risk Mapping (NCERM) der Environment Agency für England an beliebigen Koordinaten unter einem gewählten Managementszenario, Zeithorizont und Klimazuschlag ab. Dieses Paket stellt einen schnellen, H3-indizierten SQLite-Reader sowie die Build-Pipeline für `coastal-england.db` bereit.

## Installation

```sh
npm install @mailwoman/coastal
```

Erfordert Node.js `^24.22.3 || >=26.13.1`.

## Schnellstart

```ts
import { CoastalErosionLookup, DEFAULT_NCERM_SCENARIO } from "@mailwoman/coastal"

using lookup = new CoastalErosionLookup({
	databasePath: "/path/to/coastal-england.db",
})

const reading = lookup.lookup(50.7433, 0.2003, DEFAULT_NCERM_SCENARIO)

if (reading.kind === "designated") {
	for (const zone of reading.designations) {
		console.log(zone.distanceM, zone.defenceType, zone.policy)
	}
}

const instability = lookup.groundInstabilityAt(50.7433, 0.2003)
```

## Messwerte und Szenarien

Jede Abfrage erfordert einen Szenarioschlüssel und gibt entweder `designated` oder `unknown` zurück. Unbekannte Szenarioschlüssel lösen einen Fehler aus, sodass ein Tippfehler niemals als leeres Ergebnis erscheint.

| Art          | Bedeutung                                                                                               |
| ------------ | ------------------------------------------------------------------------------------------------------- |
| `designated` | Mindestens ein amtliches Erosionspolygon für das angeforderte Szenario enthält die Koordinate.          |
| `unknown`    | Kein Erosionspolygon für dieses Szenario enthält den Punkt. Dieser Wert bescheinigt niemals Sicherheit. |

NCERM veröffentlicht keinen abgebildeten Geltungsbereich, daher besitzt diese Schicht keinen `designated_absence`-Messwert. Eine Koordinate außerhalb jedes Polygons kann im Landesinneren oder an einem nicht kartierten Küstenabschnitt liegen.

Zwölf Szenarien erstrecken sich über drei Achsen und werden ohne das Präfix `NCERM_` geschlüsselt (zum Beispiel `NFI_2055_0CC` oder `SMP_2105_95CC`, wobei `DEFAULT_NCERM_SCENARIO` auf `NFI_2055_0CC` gesetzt ist):

| Achse              | Werte                                                                                     |
| ------------------ | ----------------------------------------------------------------------------------------- |
| Managementszenario | `NFI` (keine künftigen Eingriffe) oder `SMP` (mit umgesetzten Shoreline Management Plans) |
| Zeithorizont       | `2055` (mittelfristig) oder `2105` (langfristig)                                          |
| Klimazuschlag      | `0CC` (heutiger Stand), `70CC` (UKCP18 RCP8.5, 70. Perzentil), `95CC` (95. Perzentil)     |

Polygone zur Bodeninstabilität beschreiben eine eigene Gefahr, liegen in einer separaten Tabelle und sind ausschließlich über `groundInstabilityAt(latitude, longitude)` zugänglich.

## Datenbank erstellen

Installieren Sie das britische OSTN15-Datumsgitter einmalig, damit die Umprojektion von OSGB36 nach WGS84 auf den Meter genau bleibt, und erstellen und verifizieren Sie die Datenbank anschließend gegen den OGC API Features-Dienst der Environment Agency mit der [`mailwoman`](https://www.npmjs.com/package/mailwoman)-CLI:

```sh
projsync --area-of-use "United Kingdom"
mailwoman gazetteer build coastal --verify
```

## Datenquellenangabe

NCERM-Daten für England werden unter der Open Government Licence v3.0 veröffentlicht. Jede Weiterverbreitung oder öffentliche Darstellung von Ergebnissen aus `coastal-england.db` muss folgenden Hinweis enthalten:

> © Environment Agency copyright and/or database right 2025. All rights reserved.

Die Environment Agency weist darauf hin, dass NCERM-Daten keine Aussagen zu einzelnen Grundstücken liefern können und keine Aussagen zu Überschwemmungen treffen. Jeder Messwert enthält die Produktbeschränkungen der Behörde in `reading.limits`.

## Lizenz

Doppellizenziert unter `AGPL-3.0-only OR LicenseRef-Commercial`. Eine kommerzielle Lizenz entbindet von den AGPL-Quellcode-Offenlegungspflichten — siehe [mailwoman.post/license](https://mailwoman.post/license).
