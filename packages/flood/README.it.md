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
