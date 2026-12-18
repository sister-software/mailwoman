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
