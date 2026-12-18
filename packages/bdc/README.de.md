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
