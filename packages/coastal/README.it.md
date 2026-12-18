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

# @mailwoman/coastal

Interroga il National Coastal Erosion Risk Mapping (NCERM) della Environment Agency per l'Inghilterra in corrispondenza di qualsiasi coordinata secondo uno scenario di gestione, un orizzonte temporale e un margine climatico scelti. Questo pacchetto fornisce un lettore SQLite veloce indicizzato con H3 e la pipeline di costruzione per `coastal-england.db`.

## Installazione

```sh
npm install @mailwoman/coastal
```

Richiede Node.js `^24.22.3 || >=26.13.1`.

## Avvio rapido

```ts
import { CoastalErosionLookup, DEFAULT_NCERM_SCENARIO } from "@mailwoman/coastal"

using lookup = new CoastalErosionLookup({
	databasePath: "/path/to/coastal-england.db",
})

const reading = lookup.lookup(50.7433, 0.2003, DEFAULT_NCERM_SCENARIO)

if (reading.kind === "designated") {
	for (const zone of reading.designations) {
		console.log(zone.distanceM, zone.defenceType, zone.policy)
	}
}

const instability = lookup.groundInstabilityAt(50.7433, 0.2003)
```

## Letture e scenari

Ogni ricerca richiede una chiave di scenario e restituisce `designated` oppure `unknown`. Le chiavi di scenario non riconosciute sollevano un errore affinché un refuso non si presenti mai come risultato vuoto.

| Tipo         | Significato                                                                                                     |
| ------------ | --------------------------------------------------------------------------------------------------------------- |
| `designated` | Uno o più poligoni ufficiali di erosione per lo scenario richiesto contengono la coordinata.                    |
| `unknown`    | Nessun poligono di erosione per quello scenario contiene il punto. Questa lettura non garantisce mai sicurezza. |

NCERM non pubblica un perimetro dell'estensione mappata, quindi questo livello non prevede una lettura `designated_absence`. Una coordinata esterna a qualsiasi poligono può trovarsi nell'entroterra o su un tratto di costa non mappato.

Dodici scenari coprono tre assi, identificati senza il prefisso `NCERM_` (ad esempio `NFI_2055_0CC` o `SMP_2105_95CC`, con `DEFAULT_NCERM_SCENARIO` impostato su `NFI_2055_0CC`):

| Asse                 | Valori                                                                                     |
| -------------------- | ------------------------------------------------------------------------------------------ |
| Scenario di gestione | `NFI` (nessun intervento futuro) o `SMP` (con Shoreline Management Plans attuati)          |
| Orizzonte temporale  | `2055` (medio termine) o `2105` (lungo termine)                                            |
| Margine climatico    | `0CC` (situazione attuale), `70CC` (70° percentile UKCP18 RCP8.5), `95CC` (95° percentile) |

I poligoni di instabilità del suolo descrivono un pericolo distinto, risiedono in una propria tabella e sono accessibili solo tramite `groundInstabilityAt(latitude, longitude)`.

## Costruire il database

Installare una volta la griglia di datum britannica OSTN15 affinché la riproiezione da OSGB36 a WGS84 mantenga una precisione metrica, quindi costruire e verificare rispetto al servizio OGC API Features della Environment Agency con la CLI [`mailwoman`](https://www.npmjs.com/package/mailwoman):

```sh
projsync --area-of-use "United Kingdom"
mailwoman gazetteer build coastal --verify
```

## Attribuzione dei dati

I dati NCERM per l'Inghilterra sono pubblicati con Open Government Licence v3.0. Ogni ridistribuzione o esposizione pubblica di risultati provenienti da `coastal-england.db` deve includere questo credito:

> © Environment Agency copyright and/or database right 2025. All rights reserved.

La Environment Agency dichiara che i dati NCERM non possono fornire dettagli per singole proprietà e non formulano alcuna indicazione sulle alluvioni. Ogni lettura include i limiti di prodotto dell'autorità in `reading.limits`.

## Licenza

Con doppia licenza `AGPL-3.0-only OR LicenseRef-Commercial`. La licenza commerciale elimina gli obblighi di condivisione del codice sorgente AGPL — vedere [mailwoman.post/license](https://mailwoman.post/license).
