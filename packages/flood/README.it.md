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

# @mailwoman/flood

Interroga le designazioni della Flood Map for Planning della Environment Agency per l'Inghilterra con precisione a livello di edificio. Questo pacchetto fornisce un lettore SQLite veloce indicizzato con H3 su poligoni ufficiali non semplificati e la pipeline di costruzione per `flood.db`.

## Installazione

```sh
npm install @mailwoman/flood
```

Richiede Node.js `^24.22.3 || >=26.13.1`.

## Avvio rapido

```ts
import { FloodZoneLookup } from "@mailwoman/flood"

using lookup = new FloodZoneLookup({
	databasePath: "/path/to/flood.db",
})

const reading = lookup.lookup(51.5007, -0.1246)
console.log(reading.kind, reading.zoneCode, reading.definition?.label)
```

## Letture

Il lettore mantiene rigorosamente separate le zone designate, le assenze designate e il territorio non mappato:

| Tipo                 | Significato                                                                                                       |
| -------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `designated`         | La Environment Agency assegna `FZ2` o `FZ3` a questa coordinata, verificata rispetto ad anelli non semplificati.  |
| `designated_absence` | Il punto si trova all'interno dell'area mappata dell'Inghilterra al di fuori di `FZ2` e `FZ3` (Flood Zone 1).     |
| `unknown`            | Il punto si trova al di fuori dell'area coperta per l'Inghilterra (ad esempio Galles, Scozia o Irlanda del Nord). |

Ogni lettura è un'affermazione sulla mappa dell'autorità, non una valutazione individuale del rischio per una proprietà. Flood Zone 1 non fornisce indicazioni su acque superficiali, falde freatiche, guasti fognari o rischio residuo dietro opere di difesa dalle inondazioni. Ogni lettura include i limiti dichiarati dall'autorità in `reading.limits`.

## Costruire il database

Installa una sola volta la griglia di datum UK OSTN15 affinché la riproiezione da OSGB36 a WGS84 mantenga una precisione al metro, quindi costruisci e verifica rispetto al servizio OGC API Features della Environment Agency con la CLI [`mailwoman`](https://www.npmjs.com/package/mailwoman):

```sh
projsync --area-of-use "United Kingdom"
mailwoman gazetteer build flood --verify
```

## Attribuzione dei dati

I dati della Flood Map for Planning e il confine dell'Inghilterra dell'Office for National Statistics sono pubblicati sotto la Open Government Licence v3.0. Ogni ridistribuzione o visualizzazione pubblica di risultati da `flood.db` deve includere entrambi i crediti:

> © Environment Agency copyright and/or database right 2025. All rights reserved.

> Contains National Statistics data © Crown copyright and database right 2025. Contains OS data © Crown copyright and database right 2025.

## Licenza

Doppia licenza sotto `AGPL-3.0-only OR LicenseRef-Commercial`. La licenza commerciale elimina gli obblighi di condivisione del codice sorgente della AGPL — vedi [mailwoman.post/license](https://mailwoman.post/license).
