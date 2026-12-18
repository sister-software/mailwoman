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

# @mailwoman/annotations

Arricchisci qualsiasi coordinata geocodificata con fusi orari, UN/LOCODE, regioni NUTS, formati di coordinate (DMS, MGRS, geohash, Maidenhead, Web Mercator), valuta, prefissi telefonici internazionali e orari solari — poi serializza una sola volta in camelCase nativo, JSON compatibile con OpenCage o JSON-LD `Place` di schema.org.

## Installazione

```sh
npm install @mailwoman/annotations
```

## Avvio rapido

```ts
import { composeAnnotators, toOpenCage, toSchemaOrg, type Annotator } from "@mailwoman/annotations"

const flagAnnotator: Annotator = ({ countryCode }) => (countryCode === "US" ? { flag: "🇺🇸" } : {})

const annotate = composeAnnotators([flagAnnotator])
const set = await annotate({ lat: 38.8977, lon: -77.0365, countryCode: "US" })

toOpenCage(set) // { flag: "🇺🇸" }
toSchemaOrg({
	lat: 38.8977,
	lon: -77.0365,
	streetAddress: "1600 Pennsylvania Ave NW",
	locality: "Washington",
	region: "DC",
	postalCode: "20500",
	countryCode: "US",
})
```

## Come funziona

Ogni provider di arricchimento implementa la firma `Annotator` `(input: AnnotatorInput) => Partial<AnnotationSet>` e restituisce soltanto i campi di propria competenza. `composeAnnotators()` esegue tutti gli annotatori in parallelo, unisce i loro risultati su `emptyAnnotationSet()` e isola gli errori in modo che un provider che solleva un'eccezione non interrompa mai la risposta.

Gli annotatori pronti all'uso sono disponibili come pacchetti indipendenti:

- [`@mailwoman/timezone-lookup`](https://www.npmjs.com/package/@mailwoman/timezone-lookup) — fuso orario IANA e scostamento UTC
- [`@mailwoman/nuts-lookup`](https://www.npmjs.com/package/@mailwoman/nuts-lookup) — codici delle regioni statistiche NUTS dell'UE
- [`@mailwoman/un-locode-lookup`](https://www.npmjs.com/package/@mailwoman/un-locode-lookup) — codici di commercio e trasporto UN/LOCODE
- [`@mailwoman/spatial`](https://www.npmjs.com/package/@mailwoman/spatial) e [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex) — proiezioni di coordinate e metadati di riferimento dei paesi

## Licenza

Doppia licenza sotto `AGPL-3.0-only OR LicenseRef-Commercial`. La licenza commerciale esonera dagli obblighi di condivisione del codice sorgente dell'AGPL — vedi [mailwoman.post/license](https://mailwoman.post/license).
