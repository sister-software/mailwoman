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

# @mailwoman/bdc

Fragt Verfügbarkeitsmeldungen der FCC Broadband Data Collection (BDC) nach Census Block oder H3-Zelle ab, untersucht Geschwindigkeitsklassen von Anbietern und verknüpft Meldedatensätze mit physischen Nachweisen zu Telekommunikationsinfrastruktur.

## Installation

```sh
npm install @mailwoman/bdc
```

Erfordert Node.js `^24.22.3 || >=26.13.1`.

## Schnellstart

```ts
import { BroadbandTechnologyCode, filingLandscape, pluckBroadbandTechnologyCategoryFromCode } from "@mailwoman/bdc"
import { DatabaseClient } from "@mailwoman/sqlite/client"

using db = new DatabaseClient("/path/to/bdc.db", { readOnly: true })

const landscape = await filingLandscape(db, {
	geoids: ["360470504012000"],
})

console.log(landscape.vintage, landscape.surveyed_block_count, landscape.filings)
console.log(pluckBroadbandTechnologyCategoryFromCode(BroadbandTechnologyCode.OpticalCarrierFiber)) // "FIBER"
```

## Funktionen

- **Zusammenfassung der Blockmeldungen (`filingLandscape`, `geoidCellResolver`):** Fasst unterschiedliche Anbieter-Blockzahlen nach Technologiecode und Download-Geschwindigkeitsklasse (`under-25`, `25-100`, `100-1000`, `gigabit`) zusammen und hält erfasste Blöcke von nicht erfassten Gebieten getrennt.
- **Nachweise zu Breitbandangaben (`plausibilityCheck`, `nearestInfrastructure`):** Kombiniert BDC-Meldezusammenfassungen mit den k nächstgelegenen Telekommunikationsinfrastruktur-POIs (`telecom_exchange`, `telecom_cabinet`, `data_center`, `tower_comms`) und gibt eine Enthaltung zurück, wenn keine Erhebungsdaten vorliegen.
- **Dossier-Integration (`bdcLayerReadings`, `bdcTechnologyLayer`):** Wandelt Kabel- und Glasfasermeldungen auf Blockebene in datierte Layer-Messwerte für [`@mailwoman/dossier`](https://www.npmjs.com/package/@mailwoman/dossier) um.
- **Typisierte FCC-Technologien:** Exportiert `BroadbandTechnologyCode`, `BroadbandTechnologyCategory` sowie Kategorie-Nachschlagehilfen für DSL-, Kabel-, Glasfaser-, Fixed-Wireless- und Satellitencodes.
- **Datenbank-Builder-SDK (`@mailwoman/bdc/sdk/*`):** Lädt, parst und importiert FCC-Verfügbarkeits-CSVs in eine versiegelte `bdc.db`-SQLite-Schicht, die nach 15-stelligen Census-Block-GEOIDs und H3-Zellen indiziert ist.

## Abgrenzung zur CostQuest Fabric

Die FCC BDC Fabric (die `location_id`-Werte von Broadband Serviceable Locations auf Gebäudepunkte und Flurstücke abbildet) wird von CostQuest Associates lizenziert. Dieses Paket importiert, liefert oder leitet niemals Daten aus der Fabric ab. Jede gespeicherte `location_id` bleibt ein opaker Join-Schlüssel, den lizenzierte Fabric-Nutzer mit ihrer eigenen Kopie verknüpfen können, während die gesamte integrierte räumliche Indizierung auf Census-Block- und H3-Ebene arbeitet.

## Datenquellenangabe

Öffentliche Verfügbarkeitsmeldungen der FCC Broadband Data Collection sind Werke der Regierung der Vereinigten Staaten (Federal Communications Commission).

## Lizenz

Doppellizenziert unter `AGPL-3.0-only OR LicenseRef-Commercial`. Eine kommerzielle Lizenz entbindet von den AGPL-Quellcode-Offenlegungspflichten — siehe [mailwoman.post/license](https://mailwoman.post/license).
