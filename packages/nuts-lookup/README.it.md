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

# @mailwoman/nuts-lookup

Risolve qualsiasi latitudine e longitudine dell'Unione Europea nella corrispondente gerarchia statistica regionale Eurostat NUTS (livelli 1, 2 e 3) offline in pochi millisecondi. Esegue query point-in-polygon su un database locale `node:sqlite` e si collega direttamente a [`@mailwoman/annotations`](https://www.npmjs.com/package/@mailwoman/annotations).

## Installazione

```sh
npm install @mailwoman/nuts-lookup
```

## Guida rapida

Genera un database SQLite di lookup da un file GeoJSON NUTS [Eurostat GISCO](https://ec.europa.eu/eurostat/web/gisco), quindi esegui query dalla CLI o da Node:

```sh
npx @mailwoman/nuts-lookup build --geojson NUTS_RG_03M_2021_4326.geojson --out nuts.db
npx @mailwoman/nuts-lookup --db nuts.db -- 52.52 13.405
# {"nuts":{"level1":"DE3","level2":"DE30","level3":"DE300"}}
```

```ts
import { NUTSLookup, makeNUTSAnnotator } from "@mailwoman/nuts-lookup"

using lookup = new NUTSLookup({ databasePath: "nuts.db" })
lookup.explore(52.52, 13.405)
// { level1: "DE3", level2: "DE30", level3: "DE300" }

const annotator = makeNUTSAnnotator(lookup)
```

Poiché i codici NUTS sono annidati per prefisso (`DE3` → `DE30` → `DE300`), `explore()` individua il poligono contenitore più specifico e ricava automaticamente i livelli superiori. Le coordinate al di fuori della copertura NUTS UE restituiscono `null`.

## Attribuzione dei dati

Costruito dai file di confini NUTS Eurostat GISCO (© EuroGeographics per i confini amministrativi). Questo pacchetto non include dati di confine. Genera il database dal download GeoJSON di Eurostat.

## Licenza

Doppia licenza `AGPL-3.0-only OR LicenseRef-Commercial`. La licenza commerciale esonera dagli obblighi di condivisione del codice sorgente previsti dalla AGPL — vedi [mailwoman.post/license](https://mailwoman.post/license).
