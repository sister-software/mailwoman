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

# @mailwoman/filer

Risolvi e incrocia i dichiaranti statunitensi di banda larga e telecomunicazioni tra FCC Registration Numbers (FRNs), ID dichiarante Form 499, ID provider BDC e gruppi societari di holding a qualsiasi data.

## Installazione

```sh
npm install @mailwoman/filer
```

Richiede Node.js `^24.22.3 || >=26.13.1`.

## Avvio rapido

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

## Funzionalità

- **Ricerca incrociata per identificatore (`filerLookup`):** Interroga per corrispondenza esatta su `frn`, `form499ID` o `bdcProviderID`, restituendo gli identificatori collegati della stessa entità, gli attributi più recenti, i cluster autorevoli e il `primary_frn` derivato.
- **Separazione tra relazioni autorevoli e inferite:** Mantiene le relazioni ufficiali di medesima entità provenienti da FCC Form 499 e BDC rigorosamente separate dai collegamenti inferiti per corrispondenza di nome o da SEC Exhibit 21 (`inferred_links`), senza mai confonderli.
- **Ambito temporale `asOf`:** Valuta intervalli di validità semiaperti (`valid_from` fino a `valid_to`) su ogni arco e appartenenza, così le interrogazioni ricostruiscono esattamente il grafo dei dichiaranti in vigore in una data storica.
- **Aggregazioni di famiglie societarie (`familyRollup`):** Ispeziona relazioni di holding, capogruppo, controllata e gestione indipendentemente dai cluster di entità, preservando ogni nome visualizzato di origine e il conteggio dei membri distinti.
- **Utility FRN tipizzate (`toFRN`, `isFRN`, `pickPrimaryFRN`):** Valida e completa con zeri iniziali gli FCC Registration Numbers a 10 cifre e seleziona un FRN primario dalle dichiarazioni Form 499 recenti.
- **SDK per la costruzione del database (`@mailwoman/filer/sdk/*`):** Acquisisce i record dei dichiaranti FCC Form 499, gli elenchi dei provider BDC e le comunicazioni SEC Exhibit 21 in una tabella di raccordo SQLite `filer.db` sigillata e con tracciamento della provenienza.

## Attribuzione dei dati

I record sorgente provengono da documenti pubblici del governo statunitense pubblicati dalla Federal Communications Commission (Form 499 Filer Database e Broadband Data Collection Provider List) e dalla US Securities and Exchange Commission (EDGAR Exhibit 21).

## Licenza

Doppia licenza `AGPL-3.0-only OR LicenseRef-Commercial`. La licenza commerciale elimina gli obblighi di condivisione del codice sorgente previsti dalla AGPL — consulta [mailwoman.post/license](https://mailwoman.post/license).
