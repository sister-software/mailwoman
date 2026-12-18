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

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/static/img/mailwoman-seal-magenta.svg">
    <img src="docs/static/img/mailwoman-seal-navy.svg" alt="" width="96" height="96">
  </picture>
</p>

<h1 align="center">Mailwoman</h1>

<p align="center"><strong>Un parser di indirizzi postali calibrato e aumentato tramite retrieval.</strong></p>

<p align="center">
  <a href="https://www.npmjs.com/package/mailwoman"><img alt="versione npm" src="https://img.shields.io/npm/v/mailwoman?color=ff00b0&label=npm"></a>
  <a href="https://github.com/sister-software/mailwoman/actions/workflows/test.yml"><img alt="Test" src="https://img.shields.io/github/actions/workflow/status/sister-software/mailwoman/test.yml?branch=main&label=tests"></a>
  <a href="https://www.bestpractices.dev/projects/13577"><img alt="OpenSSF Best Practices" src="https://www.bestpractices.dev/projects/13577/badge"></a>
  <img alt="licenza" src="https://img.shields.io/npm/l/mailwoman?color=663399">
  <img alt="versione Node" src="https://img.shields.io/node/v/mailwoman?color=339933">
</p>

<p align="center">
  <a href="https://mailwoman.post/demo"><strong>Demo live</strong></a> ·
  <a href="https://mailwoman.post">Documentazione e blog</a> ·
  <a href="https://mailwoman.post/start">Per iniziare</a>
</p>

<p align="center">
  <img src="docs/static/img/readme-terminal.svg" alt="Sessione terminale: npx mailwoman parse trasforma un indirizzo in testo libero in componenti JSON strutturati" width="760">
</p>

Mailwoman trasforma indirizzi postali in testo libero in componenti strutturati (numero
civico, strada, località, regione, codice postale, paese) e li risolve in coordinate
utilizzando un gazetteer aperto. È un piccolo encoder transformer (~30M parametri) che
esegue classificazione di token BIO su uno schema a 33 etichette. **Non è** un LLM e nessuna
sua parte è generativa. Esegue il riconoscimento convenzionale di entità, un metodo adatto a
stringhe brevi e strutturate.

Funziona in Node.js e nel browser, senza Elasticsearch né un'installazione di libpostal da
diversi gigabyte. Il modello pesa circa 30 MB. Risolve le coordinate da un gazetteer SQLite
al livello più fine disponibile: amministrativo, codice postale, strada o edificio (registri
nazionali statunitensi e francesi).

```sh
npx mailwoman parse "1600 Amphitheatre Parkway, Mountain View, CA 94043"
```

## Installazione

```sh npm2yarn
npm install mailwoman
```

Questo comando installa la CLI, il runtime neurale e i pesi del modello inglese americano.
Per gli indirizzi francesi, aggiungi `@mailwoman/neural-weights-fr-fr`. Per la risoluzione
delle coordinate, aggiungi `@mailwoman/resolver-wof-sqlite`.

> [!IMPORTANT]
> Richiede Node.js ≥ 24.18.0.

## CLI

```sh
# Scomporre un indirizzo nei suoi componenti
mailwoman parse "350 5th Ave, New York, NY 10118"

# Altri formati di output
mailwoman parse "350 5th Ave, New York, NY 10118" --format tuple   # oppure: xml, outline

# Risolvere i componenti in un luogo Who's On First + coordinata (richiede un DB gazetteer)
mailwoman parse "350 5th Ave, New York, NY 10118" --resolve --resolve-db ./wof.sqlite

# Geocodificare (coordinata amministrativa/di codice postale)
mailwoman geocode "1600 Amphitheatre Pkwy, Mountain View, CA 94043"
```

## Libreria

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser()

const { tree } = await parser.parse("1600 Amphitheatre Parkway, Mountain View, CA 94043")
console.log(decodeAsJSON(tree))
// { region: "CA", locality: "Mountain View", street: "Amphitheatre",
//   house_number: "1600", street_suffix: "Parkway", postcode: "94043" }
```

Il [README del pacchetto `mailwoman`](./packages/mailwoman/README.md) descrive l'uso della
libreria e della CLI del pacchetto. La guida al [primo parsing](https://mailwoman.post/start)
mostra una chiamata eseguita del parser, mentre il
[riferimento della libreria](https://mailwoman.post/reference/library) elenca le interfacce
pubblicate.

## Server drop-in

Se utilizzi già uno stack di geocodifica, tre server HTTP parlano i formati di rete già
usati oggi dai tuoi client. Non richiedono né PostgreSQL, né Elasticsearch, né
un'importazione `osm2pgsql`:

| Pacchetto                                      | Protocollo                                                    | Come avviarlo                    |
| ---------------------------------------------- | ------------------------------------------------------------- | -------------------------------- |
| [`@mailwoman/nominatim`](./packages/nominatim) | Nominatim — `/search`, `/reverse`, `/status`                  | `npx @mailwoman/nominatim serve` |
| [`@mailwoman/photon`](./packages/photon)       | Autocompletamento Photon — `/api`, `/reverse` (GeoJSON)       | `npx @mailwoman/photon serve`    |
| [`@mailwoman/libpostal`](./packages/libpostal) | libpostal — `/parse`, `/expand` (nessun gazetteer necessario) | `npx @mailwoman/libpostal serve` |

Indirizza `Nominatim(domain="localhost:8080")` di geopy al primo server e la geocodifica
diretta e inversa continuerà a funzionare. L'API restituisce un blocco `annotations` in stile
OpenCage con fuso orario IANA, UN/LOCODE, codici NUTS UE, formati di coordinate, orari
solari e valuta. [`@mailwoman/annotations`](./annotations) compone tale blocco. È attivo un
endpoint ospitato compatibile con Photon per la valutazione:

```sh
curl "https://photon.mailwoman.post/api?q=berlin&limit=3"
```

Le specifiche OpenAPI 3.1 per tutti e tre sono distribuite in ciascun pacchetto e su
[mailwoman.post/openapi](https://mailwoman.post/openapi/photon.yaml).

## Confronto

Questa tabella confronta ciò di cui ciascun sistema ha bisogno per funzionare. Non confronta
l'accuratezza. Mailwoman è nato come fork di Pelias Parser e include server drop-in
compatibili a livello di protocollo per gli altri tre.

|                                  | Mailwoman                         | libpostal          | Nominatim                  | Photon                          |
| -------------------------------- | --------------------------------- | ------------------ | -------------------------- | ------------------------------- |
| Ingombro                         | Modello ~30 MB + gazetteer SQLite | File dati multi-GB | PostgreSQL + import planet | Indice Elasticsearch/OpenSearch |
| Funziona nel browser             | Sì (WebGPU / WASM)                | No                 | No                         | No                              |
| Parsing → componenti etichettati | Sì, con confidenza calibrata      | Sì                 | —                          | —                               |
| Geocodifica diretta + inversa    | Sì (gazetteer Who's On First)     | No (solo parsing)  | Sì                         | Sì                              |
| Autocompletamento / type-ahead   | Sì (API compatibile Photon)       | No                 | No                         | Sì                              |
| Annotazioni (fuso, valuta, …)    | Sì, blocco in stile OpenCage      | No                 | No                         | No                              |

## Come funziona

Il lavoro si divide in due parti:

- **Il modello apprende la grammatica.** Un sequence labeler addestrato da zero su un corpus
  eterogeneo di indirizzi reali e sintetici decide quale porzione è una strada, una località
  o un codice postale.
- **Il gazetteer fornisce la conoscenza geografica.** Un database Who's On First con
  tracciamento della provenienza risolve i componenti analizzati in luoghi reali e
  coordinate.

La conoscenza del gazetteer raggiunge il modello in inferenza come _feature di input
morbide_ (ancore). Queste feature guidano la decisione del modello senza mai sovrascriverla.
Se conosci il RAG nel mondo degli LLM, questo è RAG per la classificazione di token. I
valori di confidenza restituiti dal parser sono probabilità calibrate: quando riporta `0.88`,
è corretto circa l'88% delle volte.

Per la versione estesa, leggi [What Mailwoman Is](https://mailwoman.post/product).

## Copertura delle locale

Una locale appare qui solo quando è supportata da una valutazione basata su coordinate.

| Livello                                  | Locale                                                 | Cosa supporta il livello                                                                                                       |
| ---------------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| **1 — prima classe, con soglie attive**  | US, FR                                                 | Le soglie di valutazione per etichetta bloccano ogni rilascio. Panel coordinate FR (n=3000): 100% risolti, resolved-p90 6.6 km |
| **2 — addestrata + panel di coordinate** | IT, PT, PL, AT, CZ, DE, AU, BE, ES, NL, CH, HR, DK, FI | Panel di coordinate per locale (n=1000 ciascuno), resolved-p90 ≤ 10 km sull'intero insieme e NL resolved-p50 0.05 km           |
| **3 — addestrata, misurazione ridotta**  | NO, SE                                                 | I panel di coordinate esistono e le restanti modalità di errore sono ancora in fase di revisione.                              |

La [demo nel browser](https://mailwoman.post/demo) copre le stesse locale. Le misurazioni
per paese si trovano nella [dichiarazione di ambito](./docs/engineering/SCOPE.mdx) e nei
[rapporti di valutazione](./docs/records/evals/).

## Punti di interesse e query spaziali per agenti

Non ogni query è un indirizzo. «Ristoranti cinesi a Londra» è una ricerca d'area, e «quali
paesi europei hanno più ristoranti cinesi pro capite?» è un'aggregazione spaziale
comparativa. Mailwoman risolve ricerche di singoli luoghi contro `poi.db` (uno strato
spaziale sigillato Overture Places) e risponde a classifiche di città, regioni e paesi
contro `poi-rollups.db` (costruito accanto a `poi.db` con `mailwoman gazetteer build poi rollups`).
Le categorie prive di una fonte con licenza permissiva, come idranti e cassette postali, si
astengono intenzionalmente invece di restituire un risultato vuoto che sembri una risposta.

[`@mailwoman/mcp`](./packages/mcp) espone sette strumenti predefiniti in sola lettura su
stdio per Codex CLI, Claude Code e altri client MCP: `mailwoman_parse`, `mailwoman_geocode`,
`mailwoman_places_in_bbox`, `mailwoman_poi_search`, `mailwoman_poi_aggregate`,
`mailwoman_overpass_export` e `mailwoman_layer_manifest`. `mailwoman_poi_aggregate` riporta
conteggi osservati come limite inferiore su base `source_present`, denominatori canonici di
popolazione Who's On First, quota rispetto alla categoria omologa
(`chinese_restaurant / restaurant`), metadati espliciti di appartenenza transcontinentale e
ipotesi abduttive strutturate (`fact`, `deduction`, `estimate`, `hypothesis`) ogniqualvolta
una copertura disomogenea o la granularità tassonomica possano distorcere le classifiche.

```sh
# Cercare singoli luoghi in una località o nelle sue vicinanze
mailwoman poi "gas station near Springfield, IL" --db poi.db

# Elencare luoghi amministrativi che intersecano un bounding box WGS-84
mailwoman places --bbox=-0.2,51.45,0.05,51.55 --depth locality --format text

# Costruire il sidecar sigillato poi-rollups.db per classifiche multi-città e multi-paese
mailwoman gazetteer build poi rollups
```

Vedi la [guida alla configurazione MCP](https://mailwoman.post/guides/use-mcp), la
[guida a classifiche e aggregazione POI](https://mailwoman.post/guides/aggregate-pois) e la
[guida ai luoghi nel bounding box](https://mailwoman.post/guides/find-places-in-bbox).

## Oltre il parsing e la geocodifica

`mailwoman` è il punto di ingresso principale al toolkit `@mailwoman/*`. I pacchetti
aggiuntivi coprono:

| Pacchetto                                             | Cosa fa                                                                                                |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| [`@mailwoman/match`](./match)                         | Matcher di record geocode-first: blocco → punteggio → clustering (Fellegi-Sunter)                      |
| [`@mailwoman/entity-resolution`](./entity-resolution) | Risolvere record di indirizzi disordinati in entità geocodificate, esportare GeoJSON                   |
| [`@mailwoman/address-id`](./address-id)               | Chiave primaria stabile di indirizzo (`<state>.<H3-cell>.<hash>`) per join e deduplicazione            |
| [`@mailwoman/annotations`](./annotations)             | Il compositore di annotazioni in stile OpenCage dietro i server drop-in                                |
| [`@mailwoman/timezone-lookup`](./timezone-lookup)     | Coordinata → fuso orario IANA (point-in-polygon, `node:sqlite`)                                        |
| [`@mailwoman/un-locode-lookup`](./un-locode-lookup)   | Luogo → codici commerciali di località UN/LOCODE                                                       |
| [`@mailwoman/nuts-lookup`](./nuts-lookup)             | Coordinata UE → regioni statistiche NUTS                                                               |
| [`@mailwoman/codex`](./codex)                         | Formattatore di indirizzi postali (componenti → stringa per paese) + i dati di riferimento sottostanti |
| [`@mailwoman/mcp`](./packages/mcp)                    | Server MCP che espone parse/geocode/ricerca POI/esportazione OverpassQL agli agenti via stdio          |
| [`@mailwoman/poi-taxonomy`](./poi-taxonomy)           | Lessico di categorie dietro il rilevamento query POI: snapshot tassonomia Overture + tabella sinonimi  |

## Licenza

Mailwoman ha doppia licenza:

- **[AGPL-3.0-only](https://www.gnu.org/licenses/AGPL-3.0.html)** per uso open source. Puoi
  usare, modificare e ridistribuire il software, ma devi condividere le tue modifiche e, per i
  servizi di rete, il tuo codice sorgente.
- **Una licenza commerciale** per uso closed-source/commerciale senza l'obbligo di
  condivisione del sorgente della AGPL. Contatta `hello@sister.software`.

Le note di rilascio sono disponibili sulla [pagina GitHub releases](https://github.com/sister-software/mailwoman/releases).
Un mirror sorgente ufficiale UE è ospitato su [openCode](https://gitlab.opencode.de/sister-software/mailwoman),
e i pesi pre-addestrati dei modelli sono pubblicati su [Hugging Face](https://huggingface.co/sister-software).
Mailwoman è inoltre elencato nell'[Interoperable Europe OSS Catalogue](https://interoperable-europe.ec.europa.eu/eu-oss-catalogue/solutions/mailwoman)
e documentato sulla [OpenStreetMap Wiki](https://wiki.openstreetmap.org/wiki/Mailwoman).

L'[informativa sulla privacy](https://mailwoman.post/privacy) indica cosa raccogliamo e
cosa no. Finanziatori e sponsor possono consultare il nostro file leggibile dalle macchine
[funding.json](https://mailwoman.post/funding.json).
Vedi [Linee guida della community](https://mailwoman.post/community-guidelines),
[Linee guida per l'estrazione dei dati](https://mailwoman.post/data-extraction-guidelines),
[Rimozione per copyright](https://mailwoman.post/copyright-takedown) e
[Rimozione dei dati](https://mailwoman.post/data-takedown) per le procedure di governance e
rimozione. Segnala le vulnerabilità di sicurezza in privato seguendo
[`SECURITY.md`](./SECURITY.md).

Le parti di Mailwoman derivate da [Pelias Parser](https://github.com/pelias/parser) restano
sotto licenza MIT, e Mailwoman include dati di terze parti soggetti ai rispettivi termini.
Consulta [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md) per l'elenco completo delle
attribuzioni.

---

## Sviluppo di Mailwoman

> [!NOTE]
> **Questa sezione riguarda il lavoro _su_ Mailwoman in questo repository.** Se desideri
> soltanto _usare_ Mailwoman, i pacchetti pubblicati sopra sono tutto ciò che ti serve. Non
> hai bisogno di clonare il repository, compilare nulla né continuare a leggere.

Mailwoman è un monorepo Yarn 4: un pacchetto principale (`mailwoman`) più i workspace con
scope `@mailwoman/*` che lo compongono. Inizia con [`AGENTS.md`](./AGENTS.md) per la mappa
di orientamento (workspace, cosa leggere dopo, pipeline di rilascio) e
[`docs/records/plan/`](./docs/records/plan/) per la documentazione di progetto.

```sh
git clone https://github.com/sister-software/mailwoman.git
cd mailwoman
yarn install
yarn compile        # tsc -b su tutti i workspace
yarn test           # vitest (esegue dai sorgenti, senza precompilazione)
```

### Il motore a regole precedente

Mailwoman è nato come fork in TypeScript di [Pelias Parser](https://github.com/pelias/parser),
un motore basato su regole: un tokenizer, un insieme di classificatori basati su dizionari e
pattern e un `ExclusiveCartesianSolver` che enumerava soluzioni coerenti. Quando il sequence
labeler neurale è maturato diventando il percorso di parsing principale, il motore a regole
è stato dismesso e la v7.0.0 lo ha rimosso dal sorgente (`@mailwoman/classifiers` e
l'implementazione `@mailwoman/core/{solver,classification}`). L'ultima release standalone è
la versione congelata `@mailwoman/classifiers@6.x`. Gli utenti del pacchetto pubblicato
utilizzano esclusivamente la pipeline neurale.

### Contributi

Crea un fork e apri una pull request verso `main` da un branch di funzionalità. Includi test
unitari. Il runbook per il lavoro sui modelli (quali valutazioni una modifica deve superare,
come aggiungere un sottoinsieme di dati di addestramento) è
[`docs/engineering/CONTRIBUTING_MODEL_WORK.mdx`](./docs/engineering/CONTRIBUTING_MODEL_WORK.mdx).

## Ringraziamenti

Questo progetto si basa sul lavoro della community Pelias, OpenStreetMap, Who's On First,
OpenAddresses e del più ampio ecosistema open-geo. Vedi
[`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md).
