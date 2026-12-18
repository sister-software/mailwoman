<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-1d40bc?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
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
