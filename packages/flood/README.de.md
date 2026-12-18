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
