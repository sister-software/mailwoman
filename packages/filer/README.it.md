<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-1d40bc?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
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
