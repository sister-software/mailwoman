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

# @mailwoman/address-id

Trasforma qualsiasi indirizzo normalizzato e geocodificato in una chiave primaria stabile e indirizzata per contenuto su cui eseguire direttamente `GROUP BY` o `JOIN ON`. Due record dello stesso luogo producono la stessa chiave senza un registro centrale, un generatore di sequenze o un passaggio fuzzy.

## Installazione

```sh
npm install @mailwoman/address-id
```

## Guida rapida

```ts
import { createPostalAddressConcordance, createPostalAddressID, parsePostalAddressID } from "@mailwoman/address-id"

const id = createPostalAddressID({
	address: "10 Rue de Rivoli, 75001 Paris",
	coordinate: { latitude: 48.8566, longitude: 2.3522 },
	country: "FR",
})
// "fr.891fb466257ffff.…"

const concordance = createPostalAddressConcordance({
	address: "100 Congress Ave, Austin, TX 78701",
	coordinate: { latitude: 30.2672, longitude: -97.7431 },
	country: "US",
	region: "TX",
	externalID: "nad-uuid-1234",
	externalSource: "usgov-nad",
})

parsePostalAddressID(concordance.id)
// { country: "us", region: "tx", state: "tx", cell: "89489e34677ffff", hash: "…" }
```

## Formato della chiave

Le chiavi hanno la forma `<cc>[-<region>].<H3-cell>.<hash>` (oppure `<state>.<H3-cell>.<hash>` quando `country` è omesso):

- **Prefisso di ambito** — codice paese ISO 3166-1 alfa-2 con suddivisione facoltativa (`fr`, `us-tx`, `jp-13`), ordinato per scansioni di intervallo.
- **Cella H3** — esagono di risoluzione 9 (lato di ~174 m) che assorbe piccole oscillazioni delle coordinate tra geocodificatori diversi.
- **Hash del contenuto** — prefisso SHA-256 a 64 bit sull'indirizzo canonizzato da [`@mailwoman/normalize`](https://www.npmjs.com/package/@mailwoman/normalize), così differenze di maiuscole, minuscole e punteggiatura producono lo stesso hash.

Abbina `createPostalAddressID` a [`@mailwoman/match`](https://www.npmjs.com/package/@mailwoman/match) quando ti serve anche la corrispondenza fuzzy su record con errori di battitura o parziali.

## Licenza

Doppia licenza sotto `AGPL-3.0-only OR LicenseRef-Commercial`. La licenza commerciale esonera dagli obblighi di condivisione del codice sorgente della AGPL — vedi [mailwoman.post/license](https://mailwoman.post/license).
