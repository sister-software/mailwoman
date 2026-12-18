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

# @mailwoman/un-locode-lookup

Risolve località e coordinate in identificativi commerciali e di trasporto UN/LOCODE (`US NYC`, `NL RTM`) offline tramite `node:sqlite`. Esegue il confronto per paese e nome della località normalizzati senza segni diacritici oppure per coordinata più vicina, e si collega direttamente a [`@mailwoman/annotations`](https://www.npmjs.com/package/@mailwoman/annotations).

## Installazione

```sh
npm install @mailwoman/un-locode-lookup
```

## Guida rapida

Genera un database SQLite dall'elenco codici CSV UNECE UN/LOCODE, quindi esegui query dalla CLI o da Node:

```sh
npx @mailwoman/un-locode-lookup build --csv code-list.csv --out un-locode.db
npx @mailwoman/un-locode-lookup --db un-locode.db --country NL --name "Rotterdam"
# {"unLocode":"NL RTM"}

npx @mailwoman/un-locode-lookup --db un-locode.db -- 40.7128 -74.0060
# {"unLocode":"US NYC"}
```

```ts
import { UNLocodeLookup, makeUNLocodeAnnotator } from "@mailwoman/un-locode-lookup"

using lookup = new UNLocodeLookup({ databasePath: "un-locode.db" })
lookup.byName("US", "New York") // "US NYC"
lookup.nearest(51.92, 4.48) // "NL RTM"

const annotator = makeUNLocodeAnnotator(lookup)
```

Il confronto per nome non distingue tra maiuscole e minuscole e ignora i segni diacritici. `makeUNLocodeAnnotator()` prova prima `byName()` quando paese e nome della località sono presenti, ripiegando su `nearest()` entro `maxKm` (predefinito: 25 km).

## Attribuzione dei dati e condizioni

L'elenco dei codici proviene dalla pubblicazione [UNECE UN/LOCODE](https://unece.org/trade/cefact/unlocode-code-list-country-and-territory). Questo pacchetto non include alcuna copia del dataset UN/LOCODE. Verifica i termini di pubblicazione dell'UNECE prima di ridistribuire o utilizzare commercialmente un database generato.

## Licenza

Doppia licenza `AGPL-3.0-only OR LicenseRef-Commercial`. La licenza commerciale esonera dagli obblighi di condivisione del codice sorgente previsti dalla AGPL — vedi [mailwoman.post/license](https://mailwoman.post/license).
