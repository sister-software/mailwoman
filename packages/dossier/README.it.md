<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-active.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/dossier

Assembla dossier edilizi verificabili riferiti a una data precisa a partire da registri immobiliari, letture di layer spaziali e dichiarazioni di disponibilità degli operatori. Ogni conclusione cita i record sorgente che la sostengono e ogni lacuna emerge come una domanda esplicitamente irrisolta abbinata al record necessario per risolverla.

## Installazione

```sh
npm install @mailwoman/dossier
```

Richiede Node.js `^24.22.3 || >=26.13.1`.

## Avvio rapido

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

## Funzionalità

- **Ammissione rigorosa per `asOf`:** Ammette i record strettamente in base alla data `availableAt` della fonte, affinché un dossier storico non lasci mai trapelare informazioni pubblicate dopo la data limite.
- **Validazione preliminare (`validateRecords`):** Rileva riferimenti pendenti a entità, fonti o asserzioni, ID duplicati, date ISO malformate e coordinate fuori intervallo prima di costruire il dossier, segnalando come avvisi le date di disponibilità mancanti o le fonti non dichiarate.
- **Asserzioni con fonte e derivazioni:** Traccia asserzioni osservate, derivate e inferite lungo otto assi indipendenti e ammette asserzioni derivate solo quando ogni asserzione prerequisita è ammessa.
- **Posizionamento e letture di layer:** Collega le letture dei layer spaziali tramite soggetto edificio esplicito o appartenenza ammessa a un'estensione (`census-block:<GEOID>`, cella H3 o codice postale), elencando le letture non abbinate in `unplaced`.
- **Analisi delle eccezioni di servibilità (`explainCheck`):** Distingue le assenze rilevate dalle incognite `source_present` e costruisce ipotesi strutturate (`identity`, `access`, `capacity`, `installation`, `route`) con evidenze a supporto, in conflitto e mancanti.
- **Report con citazioni (`reportLines`, `renderReport`):** Emette record di riga tipizzati (`conclusion`, `absence`, `question`, `guidance`, `derivation`, `source`) insieme al corrispondente Markdown in cui ogni conclusione cita le proprie fonti ammesse.

## Licenza

Doppia licenza `AGPL-3.0-only OR LicenseRef-Commercial`. La licenza commerciale elimina gli obblighi di condivisione del codice sorgente previsti dall'AGPL — vedi [mailwoman.post/license](https://mailwoman.post/license).
