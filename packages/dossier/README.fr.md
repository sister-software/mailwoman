<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-active.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/dossier

Assemblez des dossiers d'immeubles auditables et datés à partir de registres fonciers, de relevés de couches spatiales et de déclarations de disponibilité d'opérateurs. Chaque conclusion cite les enregistrements sources qui la fondent, et chaque lacune apparaît comme une question explicitement non résolue associée à l'enregistrement nécessaire pour la trancher.

## Installation

```sh
npm install @mailwoman/dossier
```

Nécessite Node.js `^24.22.3 || >=26.13.1`.

## Démarrage rapide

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

## Capacités

- **Admission stricte par `asOf` :** Admet les enregistrements strictement selon la date `availableAt` de la source afin qu'un dossier historique ne laisse jamais fuiter d'informations publiées après la date de coupure.
- **Validation préalable (`validateRecords`) :** Détecte les références orphelines d'entités, de sources ou d'assertions, les identifiants en double, les dates ISO mal formées et les coordonnées hors limites avant de construire un dossier, tout en signalant en avertissement les dates de disponibilité manquantes ou les sources non déclarées.
- **Assertions sourcées et dérivations :** Suit les assertions observées, dérivées et inférées selon huit axes indépendants et n'admet les assertions dérivées que lorsque chaque assertion prérequise est admise.
- **Placement et relevés de couches :** Rattache les relevés de couches spatiales par sujet d'immeuble explicite ou par appartenance admise à une emprise (`census-block:<GEOID>`, cellule H3 ou code postal), et regroupe les relevés non appariés sous `unplaced`.
- **Analyse des exceptions d'éligibilité (`explainCheck`) :** Distingue les absences vérifiées des inconnues `source_present` et construit des hypothèses structurées (`identity`, `access`, `capacity`, `installation`, `route`) accompagnées des preuves concordantes, contradictoires et manquantes.
- **Rapports cités (`reportLines`, `renderReport`) :** Produit des enregistrements de lignes typés (`conclusion`, `absence`, `question`, `guidance`, `derivation`, `source`) ainsi qu'un rendu Markdown correspondant dans lequel chaque conclusion cite ses sources admises.

## Licence

Double licence sous `AGPL-3.0-only OR LicenseRef-Commercial`. La licence commerciale lève les obligations de partage du code source de l'AGPL — voir [mailwoman.post/license](https://mailwoman.post/license).
