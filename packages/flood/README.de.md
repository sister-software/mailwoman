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

# @mailwoman/flood

Abfrage der Ausweisungen aus der „Flood Map for Planning“ der Environment Agency für England mit Gebäudedach-Genauigkeit. Dieses Paket bietet einen schnellen H3-indizierten SQLite-Reader über unvereinfachte Behördenpolygone sowie die Build-Pipeline für `flood.db`.

## Installation

```sh
npm install @mailwoman/flood
```

Erfordert Node.js `^24.22.3 || >=26.13.1`.

## Schnellstart

```ts
import { FloodZoneLookup } from "@mailwoman/flood"

using lookup = new FloodZoneLookup({
	databasePath: "/path/to/flood.db",
})

const reading = lookup.lookup(51.5007, -0.1246)
console.log(reading.kind, reading.zoneCode, reading.definition?.label)
```

## Abfrageergebnisse

Der Reader trennt ausgewiesene Zonen, ausgewiesene Nicht-Zonen und nicht kartiertes Gebiet strikt voneinander:

| Typ                  | Bedeutung                                                                                                          |
| -------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `designated`         | Die Environment Agency weist an dieser Koordinate `FZ2` oder `FZ3` aus, geprüft gegen unvereinfachte Polygonringe. |
| `designated_absence` | Der Punkt liegt innerhalb des kartierten Gebiets von England außerhalb von `FZ2` und `FZ3` (Flood Zone 1).         |
| `unknown`            | Der Punkt liegt außerhalb des Abdeckungsgebiets von England (zum Beispiel Wales, Schottland oder Nordirland).      |

Jedes Ergebnis ist eine Aussage über die Karte der Behörde und keine individuelle Risikobewertung für ein Grundstück. Flood Zone 1 trifft keine Aussage über Oberflächenwasser, Grundwasser, Kanalisationsversagen oder Restrisiken hinter Hochwasserschutzanlagen. Jedes Ergebnis enthält die von der Behörde angegebenen Einschränkungen in `reading.limits`.

## Datenbank erstellen

Installieren Sie das britische OSTN15-Datumsgitter einmalig, damit die Umprojektion von OSGB36 nach WGS84 metergenau bleibt, und erstellen und verifizieren Sie anschließend die Datenbank gegen den OGC-API-Features-Dienst der Environment Agency mit der [`mailwoman`](https://www.npmjs.com/package/mailwoman)-CLI:

```sh
projsync --area-of-use "United Kingdom"
mailwoman gazetteer build flood --verify
```

## Datennachweis

Die Daten der „Flood Map for Planning“ und die England-Grenze des Office for National Statistics werden unter der Open Government Licence v3.0 veröffentlicht. Jede Weiterverbreitung oder öffentliche Darstellung von Ergebnissen aus `flood.db` muss beide Nachweise enthalten:

> © Environment Agency copyright and/or database right 2025. All rights reserved.

> Contains National Statistics data © Crown copyright and database right 2025. Contains OS data © Crown copyright and database right 2025.

## Lizenz

Dual lizenziert unter `AGPL-3.0-only OR LicenseRef-Commercial`. Eine kommerzielle Lizenzierung entbindet von den AGPL-Quellcode-Weitergabepflichten — siehe [mailwoman.post/license](https://mailwoman.post/license).
