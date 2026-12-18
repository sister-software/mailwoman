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

# @mailwoman/dossier

Stellen Sie prüfbare, stichtagsbezogene Gebäudedossiers aus Liegenschaftsdatensätzen, räumlichen Ebenenmessungen und Verfügbarkeitsmeldungen von Anbietern zusammen. Jede Schlussfolgerung zitiert die zugrunde liegenden Quelldatensätze, und jede Lücke erscheint als ausdrücklich ungelöste Frage zusammen mit dem Datensatz, der zu ihrer Klärung erforderlich ist.

## Installation

```sh
npm install @mailwoman/dossier
```

Erfordert Node.js `^24.22.3 || >=26.13.1`.

## Schnellstart

```ts
import { buildDossier, renderReport, reportLines, validateRecords, type DossierRecords } from "@mailwoman/dossier"

const records: DossierRecords = {
	sources: [
		{
			id: "permit-2025",
			publisher: "City Buildings Department",
			title: "Building permit",
			url: null,
			observedAt: "2025-05-10",
			availableAt: "2025-05-12",
			retrievedAt: "2026-01-15",
		},
	],
	entities: [
		{
			id: "building:harbor-house",
			kind: "building",
			label: "Harbor House",
			externalIDs: [],
		},
	],
	aliases: [],
	containment: [],
	claims: [],
	counts: [],
	events: [],
	relations: [],
	windows: [],
	availability: [],
	readings: [],
	filings: [],
}

const issues = validateRecords(records)
const dossier = buildDossier(records, { asOf: "2025-06-30" })
const lines = reportLines(dossier)
const markdown = renderReport(dossier)
```

## Funktionen

- **Strikte `asOf`-Zulassung:** Lässt Datensätze strikt anhand des `availableAt`-Datums der Quelle zu, sodass ein historisches Dossier niemals Informationen preisgibt, die nach dem Stichtag veröffentlicht wurden.
- **Vorabvalidierung (`validateRecords`):** Erkennt ins Leere laufende Entitäts-, Quellen- oder Behauptungsreferenzen, doppelte IDs, fehlerhafte ISO-Daten und Koordinaten außerhalb des gültigen Bereichs vor der Dossier-Erstellung und meldet fehlende Verfügbarkeitsdaten oder unbenannte Quellen als Warnungen.
- **Quellenbelegte Behauptungen und Ableitungen:** Verfolgt beobachtete, abgeleitete und gefolgerte Behauptungen über acht unabhängige Achsen und lässt abgeleitete Behauptungen nur dann zu, wenn jede vorausgesetzte Behauptung zugelassen ist.
- **Verortung und Ebenenmessungen:** Ordnet räumliche Ebenenmessungen über das explizite Gebäudesubjekt oder zugelassene Gebietszugehörigkeit (`census-block:<GEOID>`, H3-Zelle oder Postleitzahl) zu und führt nicht zugeordnete Messungen unter `unplaced` auf.
- **Analyse von Versorgbarkeitsausnahmen (`explainCheck`):** Unterscheidet erhobene Abwesenheiten von `source_present`-Unbekannten und erstellt strukturierte Hypothesen (`identity`, `access`, `capacity`, `installation`, `route`) mit stützenden, widersprechenden und fehlenden Belegen.
- **Zitierte Berichte (`reportLines`, `renderReport`):** Gibt typisierte Zeilendatensätze (`conclusion`, `absence`, `question`, `guidance`, `derivation`, `source`) zusammen mit passendem Markdown aus, in dem jede Schlussfolgerung ihre zugelassenen Quellen zitiert.

## Lizenz

Doppelt lizenziert unter `AGPL-3.0-only OR LicenseRef-Commercial`. Eine kommerzielle Lizenz befreit von den AGPL-Pflichten zur Quellcode-Offenlegung – siehe [mailwoman.post/license](https://mailwoman.post/license).
