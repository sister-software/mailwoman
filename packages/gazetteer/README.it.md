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

# @mailwoman/gazetteer

Leggi i record Who's On First (WOF), confronta la specificità dei tipi di luogo, attraversa gerarchie amministrative a più rami e costruisci i livelli geografici che alimentano il geocodificatore di Mailwoman.

Per le query SQLite sui luoghi a runtime, vedi [`@mailwoman/resolver-wof-sqlite`](https://www.npmjs.com/package/@mailwoman/resolver-wof-sqlite). Per la risoluzione dei segmenti di indirizzo, vedi [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver).

## Installazione

```sh
npm install @mailwoman/gazetteer
```

Richiede Node.js `^24.22.3 || >=26.13.1`.

## Avvio rapido

### Confrontare i tipi di luogo

```ts
import {
	isAtLeastAsSpecific,
	isStrictlyFiner,
	placetypeSpecificity,
} from "@mailwoman/gazetteer/whosonfirst/placetypes/specificity"

isStrictlyFiner("locality", "region") // true
isAtLeastAsSpecific("locality", "locality") // true
placetypeSpecificity("custom") // null
```

Gradi di specificità più elevati indicano unità geografiche più granulari. Entrambe le funzioni di confronto restituiscono `null` quando uno dei due tipi di luogo non è classificato.

### Leggere un record WOF locale

```ts
import { readWOFFeature, resolveWOFDataDir } from "@mailwoman/gazetteer/whosonfirst/extract-repo"

const dataDir = await resolveWOFDataDir("/data/wof-repos", "admin", "US")

if (dataDir === null) {
	throw new Error("The US administrative repository is missing")
}

const feature = await readWOFFeature(85977539, [dataDir])

if (feature !== null) {
	console.log(feature.properties["wof:name"], feature.properties["wof:placetype"])
}
```

`pluckPlacetypeSpec` e i tipi di record principali (`WOFFeature`, `WOFProperties`, `ParsedWOFPlacetype`) vengono esportati sia dalla radice del pacchetto sia da `@mailwoman/gazetteer/whosonfirst/placetypes/admin`.

### Attraversare gerarchie a più rami

```ts
import { agreedHierarchyAncestors, hierarchyAncestorsInAnyBranch } from "@mailwoman/gazetteer/whosonfirst/hierarchy"

const branches = [
	{ country_id: 1, region_id: 2, county_id: 3, locality_id: 5 },
	{ country_id: 1, region_id: 2, county_id: 4, locality_id: 5 },
]

agreedHierarchyAncestors(5, branches) // [2, 1]
hierarchyAncestorsInAnyBranch(5, branches) // Map { 1 => "country", 2 => "region", 3 => "county", 4 => "county" }
```

## Costruire database di dizionario geografico

Le pipeline di compilazione in `@mailwoman/gazetteer/tools/*` sono esposte tramite la CLI [`mailwoman`](https://www.npmjs.com/package/mailwoman):

| Comando                               | Scopo                                                                                                                         |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `mailwoman gazetteer inspect sync`    | Clona o aggiorna i repository di dati Who's On First nella radice configurata.                                                |
| `mailwoman gazetteer build admin`     | Acquisisce i dati amministrativi WOF, Overture e GeoNames, li arricchisce, li indicizza e li verifica.                        |
| `mailwoman gazetteer build candidate` | Costruisce il database dei candidati dai livelli amministrativi e supplementari.                                              |
| `mailwoman gazetteer build fts`       | Costruisce gli indici di ricerca full-text SQLite.                                                                            |
| `mailwoman gazetteer build fst`       | Costruisce indici compatti dei nomi con automi a stati finiti FST v7 (formati completo e ridotto per il solo decodificatore). |
| `mailwoman gazetteer verify`          | Verifica un database di dizionario geografico costruito tramite controlli di manifest e strutturali.                          |

Imposta `MAILWOMAN_DATA_ROOT` per scegliere dove salvare i database costruiti.

## Attribuzione dei dati

Questo pacchetto distribuisce solo codice. I database di dizionario geografico costruiti combinano set di dati aperti a monte tra cui Who's On First, GeoNames e Overture Maps, ciascuno con la propria licenza e i propri requisiti di attribuzione registrati nel `layer_manifest` di ogni database.

## Pacchetti correlati

- [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver) risolve i segmenti di indirizzo analizzati rispetto ai candidati del dizionario geografico.
- [`@mailwoman/resolver-wof-sqlite`](https://www.npmjs.com/package/@mailwoman/resolver-wof-sqlite) interroga i database SQLite dei luoghi in Node.js.
- [`@mailwoman/resolver-wof-wasm`](https://www.npmjs.com/package/@mailwoman/resolver-wof-wasm) fornisce il backend SQLite per browser.
- [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex) fornisce i dati di riferimento dei paesi e le convenzioni sugli indirizzi.

## Licenza

Doppia licenza `AGPL-3.0-only OR LicenseRef-Commercial`. La licenza commerciale esonera dagli obblighi di condivisione del codice sorgente AGPL — consulta [mailwoman.post/license](https://mailwoman.post/license).
