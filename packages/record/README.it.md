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

# @mailwoman/record

Costruisci record puliti in puro TypeScript per il matching e la deduplicazione geo-first. Normalizza indirizzi postali, analizza nomi di persona con titoli, suffissi e particelle del cognome, e rimuovi le forme giuridiche dai nomi di organizzazione tenendo conto di giurisdizione e dominio.

## Installazione

```sh
npm install @mailwoman/record
```

## Avvio rapido

```ts
import { canonicalizeOrganizationName, parsePersonName, toPostalAddress } from "@mailwoman/record"

const address = toPostalAddress(
	{ house_number: "1600", road: "Amphitheatre Parkway", city: "Mountain View", state: "CA", postcode: "94043" },
	{ country: "US" }
)
// { blockingKey: "hn=1600|st=amphitheatre parkway|loc=mountain view|reg=ca|pc=94043", formatted: "…", geocode: null, … }

parsePersonName("Dr. Elena de la Vega, MD")
// { prefix: "Dr.", given: "Elena", middle: null, family: "Vega", familyParticle: "de la", suffix: "MD", nickname: null }

canonicalizeOrganizationName("Acme Health LLC dba Acme Clinic")
// { raw: "…", canonical: "acme health", designations: ["llc"], dba: "acme clinic" }
```

## Normalizzatori

- **Record di indirizzo** (`@mailwoman/record/address`) — `toPostalAddress()` associa i componenti analizzati a una chiave di corrispondenza deterministica e a una stringa formattata da [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex), e `withGeocode()` allega le coordinate risolte e i metadati gerarchici.
- **Nomi di persona** (`@mailwoman/record/name`) — `parsePersonName()` separa prefissi, nomi e secondi nomi, particelle del cognome (`van`, `de la`, `von`), cognomi, suffissi generazionali e professionali e soprannomi, inclusa l'inversione `Last, First`.
- **Nomi di organizzazione** (`@mailwoman/record/organization`) — `canonicalizeOrganizationName()` estrae le clausole DBA e rimuove le forme giuridiche (`LLC`, `GmbH`, `SAS`), con pacchetti opzionali `{ jurisdiction, domain }` (come `{ domain: "healthcare" }` per preservare le abbreviazioni mediche).

Abbina questi normalizzatori a [`@mailwoman/match`](https://www.npmjs.com/package/@mailwoman/match) o [`@mailwoman/entity-resolution`](https://www.npmjs.com/package/@mailwoman/entity-resolution) per un record linkage end-to-end.

## Licenza

Doppia licenza sotto `AGPL-3.0-only OR LicenseRef-Commercial`. La licenza commerciale elimina gli obblighi di condivisione del codice sorgente previsti da AGPL — vedi [mailwoman.post/license](https://mailwoman.post/license).
