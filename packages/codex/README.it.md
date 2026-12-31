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

# @mailwoman/codex

Formattatore di indirizzi postali per paese, validatore di layout, generatore di chiavi canoniche e libreria di riferimento postale. Copre 197 paesi senza chiamate di rete né database ed è eseguibile in Node, browser ed edge worker.

## Installazione

```sh
npm install @mailwoman/codex
```

## Avvio rapido

```ts
import { formatAddress, formatAddressRow } from "@mailwoman/codex/address/format"

formatAddress(
	{ house_number: "1600", street: "Pennsylvania Ave NW", locality: "Washington", region: "DC", postcode: "20500" },
	"US"
)
// "1600 Pennsylvania Ave NW\nWashington, DC 20500"

formatAddress({ street: "Willy-Brandt-Straße", house_number: "1", locality: "Berlin", postcode: "10557" }, "DE", {
	singleLine: true,
})
// "Willy-Brandt-Straße 1, 10557 Berlin"

formatAddressRow({ locality: "Paris", region: "Île-de-France", postcode: "75008" }, "FR", { singleLine: true })
// { raw: "75008 Paris", components: { postcode: "75008", locality: "Paris" }, unplaced: ["region"], script: "latin" }
```

## Formattare, validare e confrontare

- **`formatAddress(components, country, options?)`** (`@mailwoman/codex/address/format`) produce righe da busta per impostazione predefinita oppure unisce le righe secondo la convenzione su singola riga di ciascun paese quando è impostato `singleLine: true`. I componenti mancanti non lasciano mai separatori superflui e un paese sconosciuto restituisce `""`.
- **`formatAddressRow(components, country, options?)`** (`@mailwoman/codex/address/format`) restituisce la stringa formattata insieme ai componenti posizionati, agli eventuali tag `unplaced` omessi dal layout del paese e all'ordine di scrittura selezionato.
- **`validateRequiredComponents(components, country, options?)`** (`@mailwoman/codex/address/validate`) verifica se una mappa di componenti soddisfa tutti i campi obbligatori del layout postale registrato per un paese.
- **`canonicalKey(components, options?)`** (`@mailwoman/codex/address/key`) genera una chiave di confronto deterministica, in minuscolo e priva di diacritici per il collegamento di record.
- **`renderAddress(layout, components)`** (`@mailwoman/codex/address/render`) restituisce segmenti `AddressPiece[]` etichettati per evidenziatori o renderer UI personalizzati.

```ts
import { canonicalKey } from "@mailwoman/codex/address/key"
import { validateRequiredComponents } from "@mailwoman/codex/address/validate"

validateRequiredComponents(
	{ house_number: "1600", street: "Pennsylvania Ave NW", locality: "Washington", region: "DC", postcode: "20500" },
	"US"
)
// { status: "valid", country: "US", missing: [], ... }

canonicalKey({
	house_number: "123",
	street: "Main",
	street_suffix: "St",
	locality: "Portland",
	region: "OR",
	postcode: "97201",
})
// "123|main|st|portland|or|97201"
```

## Tabelle di riferimento per paese

L'esportazione principale espone tabelle postali normative e tipi branded per i principali sistemi di indirizzamento (`us`, `fr`, `gb`, `de`, `ca`, `au`, `jp`, `nz`):

```ts
import { fr, us } from "@mailwoman/codex"

us.matchTrailingSuffix("Amphitheatre Pkwy")
// { canonical: "PARKWAY", matched: "Pkwy" }

fr.departementOfCodePostal("75008")
// "75"
```

| Namespace | Contenuto                                                                                                           |
| --------- | ------------------------------------------------------------------------------------------------------------------- |
| `us`      | Suffissi stradali USPS Pub 28, direzioni, designatori di unità, indirizzi militari, tipi di ZIP, codici degli stati |
| `fr`      | Utility per il codice postale di La Poste, regole CEDEX, tabelle di département e région, tipologie stradali        |
| `gb`      | Utility per i codici postali Royal Mail, nazioni costitutive, convenzioni delle post town                           |
| `de`      | Utility per Postleitzahl Deutsche Post, codici Bundesland, suffissi stradali                                        |
| `ca`      | Utility per i codici postali Canada Post, codici delle province, controlli FSA urbani e rurali                      |
| `au`      | Utility per i codici postali Australia Post e abbreviazioni degli stati                                             |
| `jp`      | Tabelle delle prefetture giapponesi e utility per gli indirizzi                                                     |
| `nz`      | Utility per codici postali e regioni della Nuova Zelanda                                                            |

Gli scheletri delle righe di indirizzo derivano da [libaddressinput](https://github.com/google/libaddressinput) di Google (Apache-2.0) e dai modelli UPU S42.

## Pacchetti correlati

- [`mailwoman`](https://www.npmjs.com/package/mailwoman) — analizza indirizzi in testo libero in componenti strutturati
- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — validazione sintattica dei codici postali, rilevamento degli intervalli e livelli di granularità
- [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver) — risolve alberi analizzati rispetto a un dizionario geografico
- [Documentazione Mailwoman](https://mailwoman.post)

## Licenza

Doppia licenza `AGPL-3.0-only OR LicenseRef-Commercial`. La licenza commerciale solleva dagli obblighi di condivisione del codice sorgente previsti dall'AGPL — vedere [mailwoman.post/license](https://mailwoman.post/license).
