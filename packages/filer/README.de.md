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

# @mailwoman/filer

Lösen Sie US-Breitband- und Telekommunikations-Meldepflichtige (Filer) über FCC Registration Numbers (FRNs), Form-499-Filer-IDs, BDC-Provider-IDs und Konzern-Holdingfamilien zu jedem beliebigen Stichtag auf und verknüpfen Sie sie miteinander.

## Installation

```sh
npm install @mailwoman/filer
```

Erfordert Node.js `^24.22.3 || >=26.13.1`.

## Schnellstart

```ts
import { familyRollup, filerLookup, toFRN, type FilerDatabase } from "@mailwoman/filer"
import { DatabaseClient } from "@mailwoman/sqlite/client"

using db = new DatabaseClient<FilerDatabase>("/path/to/filer.db", { readOnly: true })

const frn = toFRN("0001753557")

if (frn) {
	const result = await filerLookup(db, { frn, asOf: "2026-01-01" })
	console.log(result.identifiers, result.cluster, result.families)

	const families = await familyRollup(db, { nodeID: result.node.node_id, asOf: "2026-01-01" })
	console.log(families)
}
```

## Funktionen

- **Kennungsübergreifende Abfrage (`filerLookup`):** Sucht exakt nach `frn`, `form499ID` oder `bdcProviderID` und gibt verknüpfte Kennungen derselben Entität, aktuelle Attribute, maßgebliche Cluster und die abgeleitete `primary_frn` zurück.
- **Trennung von maßgeblichen und abgeleiteten Verknüpfungen:** Hält offizielle Entitätsbeziehungen aus FCC Form 499 und BDC strikt getrennt von per Namensabgleich oder SEC Exhibit 21 abgeleiteten Verknüpfungen (`inferred_links`) und vermischt beide niemals.
- **Zeitliche Abgrenzung über `asOf`:** Wertet halboffene Gültigkeitsintervalle (`valid_from` bis `valid_to`) für jede Kante und Zugehörigkeit aus, sodass Abfragen genau den an einem historischen Datum gültigen Filer-Graphen rekonstruieren.
- **Konzernfamilien-Aggregationen (`familyRollup`):** Untersucht Holding-, Mutter-, Tochter- und Verwaltungsbeziehungen unabhängig von Entitätsclustern und bewahrt jeden Quellen-Anzeigenamen sowie die Anzahl eindeutiger Mitglieder.
- **Branded-FRN-Hilfsfunktionen (`toFRN`, `isFRN`, `pickPrimaryFRN`):** Validiert und ergänzt 10-stellige FCC Registration Numbers mit führenden Nullen und wählt anhand aktueller Form-499-Meldungen eine primäre FRN aus.
- **SDK zum Datenbankaufbau (`@mailwoman/filer/sdk/*`):** Liest FCC-Form-499-Filer-Datensätze, BDC-Anbieterlisten und SEC-Exhibit-21-Angaben in eine versiegelte, provenienzverfolgte SQLite-Referenzdatenbank `filer.db` ein.

## Datenherkunft

Die Quelldaten stammen aus öffentlichen Meldungen US-amerikanischer Behörden, veröffentlicht von der Federal Communications Commission (Form 499 Filer Database und Broadband Data Collection Provider List) sowie der US Securities and Exchange Commission (EDGAR Exhibit 21).

## Lizenz

Dual lizenziert unter `AGPL-3.0-only OR LicenseRef-Commercial`. Eine kommerzielle Lizenz hebt die AGPL-Pflichten zur Veröffentlichung des Quellcodes auf – siehe [mailwoman.post/license](https://mailwoman.post/license).
