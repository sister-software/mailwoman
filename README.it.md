<p align="center">
  <a href="./README.md"><img src="docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="docs/static/img/badges/lang-it-active.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/static/img/mailwoman-seal-magenta.svg">
    <img src="docs/static/img/mailwoman-seal-navy.svg" alt="" width="96" height="96">
  </picture>
</p>

<h1 align="center">Mailwoman</h1>

<p align="center"><strong>Analizza, geocodifica e abbina gli indirizzi — interamente offline.</strong></p>

<p align="center">
  <a href="https://www.npmjs.com/package/mailwoman"><img alt="versione npm" src="https://img.shields.io/npm/v/mailwoman?color=ff00b0&label=npm"></a>
  <a href="https://github.com/sister-software/mailwoman/actions/workflows/test.yml"><img alt="Test" src="https://img.shields.io/github/actions/workflow/status/sister-software/mailwoman/test.yml?branch=main&label=tests"></a>
  <a href="https://www.bestpractices.dev/projects/13577"><img alt="OpenSSF Best Practices" src="https://www.bestpractices.dev/projects/13577/badge"></a>
  <img alt="licenza" src="https://img.shields.io/npm/l/mailwoman?color=663399">
  <img alt="versione Node" src="https://img.shields.io/node/v/mailwoman?color=339933">
</p>

<p align="center">
  <a href="https://mailwoman.post/demo"><strong>Demo live</strong></a> ·
  <a href="https://mailwoman.post/developers">Sviluppatori</a> ·
  <a href="https://mailwoman.post/start">Per iniziare</a> ·
  <a href="https://mailwoman.post/pricing">Prezzi</a>
</p>

<p align="center">
  <img src="docs/static/img/readme-terminal.svg" alt="Sessione terminale: npx mailwoman parse trasforma un indirizzo in testo libero in componenti JSON strutturati" width="760">
</p>

Mailwoman è una piattaforma offline di intelligence per gli indirizzi dedicata a parsing
multilingue, geocodifica e abbinamento dei record. Trasforma indirizzi internazionali non
strutturati in campi strutturati (numero civico, interno, strada, località, regione, codice
postale, paese), risolve le coordinate fino ai tetti e agli ingressi degli edifici laddove
registri nazionali o privati li forniscano e abbina i record di indirizzi duplicati
all'interno della tua infrastruttura — senza costi per ricerca né API di terze parti.

Un unico pacchetto npm include il modello globale quantizzato da ~22 MiB che copre oltre
215 regioni in caratteri latini e CJK. Funziona in locale in Node.js, in container isolati
e nei browser (tramite un kernel Rust WebAssembly SIMD da ~122 KiB che carica il modello da
~22 MiB), con geocodifica per l'intero pianeta su livelli dati SQLite locali in meno di
1 GB di RAM — senza cluster di ricerca da 128 GB né installazioni di libpostal da diversi
gigabyte.

```sh
npx mailwoman parse "1600 Amphitheatre Parkway, Mountain View, CA 94043"
```

## Progettato per il tuo team

- **Responsabili logistica e operations:** riduci le consegne mancate prima ancora di
  avviare il routing. Estrai ragioni sociali, interni di appartamenti e note per i corrieri
  da righe di spedizione disordinate, segnala caselle postali e fallback a bassa precisione
  prima della spedizione, monta in locale le tabelle private dei depositi e geocodifica i
  manifesti giornalieri senza costi per fermata.
- **Dirigenti e responsabili della sicurezza:** sostituisci le fatture imprevedibili per
  singola ricerca, le clausole di eliminazione delle coordinate a 30 giorni e i
  sub-responsabili esterni dei dati clienti con un'unica licenza fissa per azienda. Conserva
  in modo permanente le coordinate arricchite nei tuoi data warehouse con zero traffico in
  uscita dei dati clienti.
- **Enti e fornitori di servizi pubblici:** verifica offline i registri comunali e nazionali
  degli indirizzi, pubblica feed incrementali delle modifiche, eroga endpoint GIS OGC
  standard in reti isolate e documenta automaticamente le licenze dei dataset senza inviare
  i dati dei cittadini a cloud esterni.
- **Sviluppatori che lavorano con dati di indirizzo:** distribuisci un unico stack leggero
  (modello da ~22 MiB e livelli dati SQLite sotto 1 GB di RAM) su Node.js, Cloudflare
  Workers o browser, abbina i record duplicati in locale oppure indirizza i client Nominatim,
  Photon e libpostal esistenti verso server HTTP locali pronti all'uso.

## Installazione

```sh npm2yarn
npm install mailwoman
```

Questo comando installa la CLI, il runtime neurale e il modello globale da ~22 MiB per
caratteri latini e CJK. Per la risoluzione delle coordinate, aggiungi
`@mailwoman/resolver-wof-sqlite` e scarica i livelli geografici locali con
`mailwoman data pull`.

> [!IMPORTANT]
> Richiede Node.js `^24.24 || >=26.15.1`.

## CLI

```sh
# Analizza un indirizzo nei suoi componenti
mailwoman parse "350 5th Ave, New York, NY 10118"

# Altri formati di output
mailwoman parse "350 5th Ave, New York, NY 10118" --format tuple   # oppure: xml, outline

# Risolvi i componenti in un luogo Who's On First + coordinata (richiede un DB gazetteer)
mailwoman parse "350 5th Ave, New York, NY 10118" --resolve --resolve-db ./wof.sqlite

# Geocodifica (coordinata amministrativa/di codice postale)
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

Il [README del pacchetto `mailwoman`](./packages/mailwoman/README.it.md) descrive l'uso della
libreria e della CLI del pacchetto. La guida al [primo parsing](https://mailwoman.post/start)
mostra una chiamata eseguita del parser, mentre il
[riferimento della libreria](https://mailwoman.post/reference/library) elenca le interfacce
pubblicate.

## Server drop-in

Se utilizzi già uno stack di geocodifica, tre server HTTP parlano i formati di rete già
usati oggi dai tuoi client. Non richiedono né PostgreSQL, né Elasticsearch, né
un'importazione `osm2pgsql`:

| Pacchetto                                      | Protocollo                                                     | Come avviarlo                    |
| ---------------------------------------------- | -------------------------------------------------------------- | -------------------------------- |
| [`@mailwoman/nominatim`](./packages/nominatim) | Nominatim — `/search`, `/reverse`, `/status`                   | `npx @mailwoman/nominatim serve` |
| [`@mailwoman/photon`](./packages/photon)       | Completamento automatico Photon — `/api`, `/reverse` (GeoJSON) | `npx @mailwoman/photon serve`    |
| [`@mailwoman/libpostal`](./packages/libpostal) | libpostal — `/parse`, `/expand` (nessun gazetteer necessario)  | `npx @mailwoman/libpostal serve` |

Indirizza `Nominatim(domain="localhost:8080")` di geopy al primo server e la geocodifica
diretta e inversa continuerà a funzionare. L'API restituisce un blocco `annotations` in stile
OpenCage con fuso orario IANA, UN/LOCODE, codici NUTS UE, formati di coordinate, orari
solari e valuta. [`@mailwoman/annotations`](./packages/annotations) compone tale blocco. È attivo un
endpoint ospitato compatibile con Photon per la valutazione:

```sh
curl "https://photon.mailwoman.post/api?q=berlin&limit=3"
```

Le specifiche OpenAPI 3.1 per tutti e tre sono distribuite in ciascun pacchetto e su
[mailwoman.post/openapi](https://mailwoman.post/openapi/photon.json).

## Confronto

Questa tabella confronta ciò di cui ciascun sistema ha bisogno per funzionare. Non confronta
l'accuratezza. Mailwoman è nato come fork di Pelias Parser e include server drop-in
compatibili a livello di protocollo per gli altri tre.

|                                       | Mailwoman                                                    | libpostal          | Nominatim                  | Photon                          |
| ------------------------------------- | ------------------------------------------------------------ | ------------------ | -------------------------- | ------------------------------- |
| Ingombro                              | Modello ~22 MiB + gazetteer SQLite                           | File dati multi-GB | PostgreSQL + import planet | Indice Elasticsearch/OpenSearch |
| Funziona nel browser                  | Sì (WASM)                                                    | No                 | No                         | No                              |
| Parsing → componenti etichettati      | Sì, con punteggi dei nodi (calibrazione isotonica opzionale) | Sì                 | —                          | —                               |
| Geocodifica diretta + inversa         | Sì (gazetteer Who's On First)                                | No (solo parsing)  | Sì                         | Sì                              |
| Completamento automatico / type-ahead | Sì (API compatibile Photon)                                  | No                 | No                         | Sì                              |
| Annotazioni (fuso, valuta, …)         | Sì, blocco in stile OpenCage                                 | No                 | No                         | No                              |

## Come funziona

Il lavoro si divide in due parti:

- **Il modello apprende la grammatica degli indirizzi.** Un transformer byte-stem
  deterministico da 22,6M parametri (~22 MiB int8) esegue classificazione di token BIO su
  uno schema postale a 49 etichette per riconoscere vie, interni, località e codici postali
  senza allucinazioni generative.
- **Il gazetteer fornisce la conoscenza geografica.** Un database SQLite Who's On First con
  tracciamento della provenienza risolve i componenti analizzati in luoghi reali e
  coordinate.

La conoscenza del gazetteer raggiunge il modello in inferenza come _feature di input
soft_ (ancore). Queste feature guidano la decisione del modello senza mai sovrascriverla.
Se conosci il RAG nel mondo degli LLM, questo è RAG per la classificazione di token. Ogni
componente analizzato registra un punteggio di etichetta grezzo dal decoder neurale, e una
tabella di calibrazione isotonica opzionale (`createCalibrator`) può mappare i punteggi
grezzi alle frequenze osservate per una versione corrispondente del modello. Il parser
Node.js predefinito non applica alcuna tabella di calibrazione (vedi [Cosa può dirti un
punteggio di confidenza](https://mailwoman.post/explanation/confidence-and-limits)).

Per la versione estesa, leggi [Cos'è Mailwoman](https://mailwoman.post/product).

## Copertura linguistica e geografica

Il modello globale byte-stem unificato gestisce caratteri latini e CJK in un'unica testa a
49 etichette. Gli obiettivi di supporto sono dichiarati in
[`packages/codex/lib/support/targets.json`](./packages/codex/lib/support/targets.json),
dove ogni paese e sistema di scrittura elencato è verificato da casi gauntlet superati e
controlli di rilascio:

| Profondità di supporto   | Paesi (sistemi di scrittura)                                                        | Evidenze                                                                                                         |
| ------------------------ | ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| **Punto indirizzo**      | US (`en-Latn`), FR (`fr-Latn`), NO (`nb-Latn`)                                      | Casi gauntlet dell'intera pipeline, registri nazionali dei punti indirizzo e requisiti di rilascio (`v25`/`v26`) |
| **Strada**               | CA (`en-Latn`), IN (`en-Latn`), BR (`pt-Latn`), MX (`es-Latn`), ZA (`en-Latn`)      | Casi gauntlet a livello di strada e requisiti di valutazione held-out per paese                                  |
| **Località**             | GB, NZ, DE, ES, IT, AT, AU, BE, CH, NL, PL, PT, SE, UY (latino), più US (`ja-Jpan`) | Casi gauntlet a livello di località, panel di coordinate per paese e requisiti di rilascio held-out              |
| **Codice postale / CJK** | JP (`ja-Jpan`), più parsing byte-stem unificato e board di coordinate per KR e TW   | Casi gauntlet JP a livello di codice postale e board di coordinate da 20.000 righe per JP, KR e TW               |

La [demo nel browser](https://mailwoman.post/demo) utilizza lo stesso modello globale. Le
misurazioni per paese e i dettagli di copertura si trovano nella [dichiarazione di
ambito](./docs/articles/reference/support.mdx) e nei [rapporti di valutazione](./docs/records/evals/).

## Punti di interesse e query spaziali per agenti

Non ogni query è un indirizzo. «Ristoranti cinesi a Londra» è una ricerca d'area, e «quali
paesi europei hanno più ristoranti cinesi pro capite?» è un'aggregazione spaziale
comparativa. Mailwoman risolve ricerche di singoli luoghi su `poi.db` (un livello
spaziale sigillato Overture Places) e risponde a classifiche di città, regioni e paesi
su `poi-rollups.db` (costruito accanto a `poi.db` con `mailwoman gazetteer build poi rollups`).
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
# Cerca singoli luoghi in una località o nelle sue vicinanze
mailwoman poi "gas station near Springfield, IL" --db poi.db

# Elenca i luoghi amministrativi che intersecano un bounding box WGS-84
mailwoman places --bbox=-0.2,51.45,0.05,51.55 --depth locality --format text

# Genera il sidecar sigillato poi-rollups.db per classifiche multi-città e multi-paese
mailwoman gazetteer build poi rollups
```

Vedi la [guida alla configurazione MCP](https://mailwoman.post/guides/use-mcp), la
[guida a classifiche e aggregazione POI](https://mailwoman.post/guides/aggregate-pois) e la
[guida ai luoghi nel bounding box](https://mailwoman.post/guides/find-places-in-bbox).

## Abbinamento dei record, arricchimento e pacchetti dell'ecosistema

`mailwoman` è il punto di ingresso principale al toolkit di intelligence per gli indirizzi
`@mailwoman/*`. I pacchetti aggiuntivi coprono abbinamento dei record, formattazione,
arricchimento geografico e strumenti per agenti:

| Pacchetto                                                      | Cosa fa                                                                                                |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| [`@mailwoman/match`](./packages/match)                         | Matcher di record geocode-first: blocco → punteggio → clustering (Fellegi-Sunter)                      |
| [`@mailwoman/entity-resolution`](./packages/entity-resolution) | Risolve record di indirizzi disordinati in entità geocodificate ed esporta in GeoJSON                  |
| [`@mailwoman/address-id`](./packages/address-id)               | Chiave primaria stabile di indirizzo (`<state>.<H3-cell>.<hash>`) per join e deduplicazione            |
| [`@mailwoman/annotations`](./packages/annotations)             | Il compositore di annotazioni in stile OpenCage dietro i server drop-in                                |
| [`@mailwoman/timezone-lookup`](./packages/timezone-lookup)     | Coordinata → fuso orario IANA (point-in-polygon, `node:sqlite`)                                        |
| [`@mailwoman/un-locode-lookup`](./packages/un-locode-lookup)   | Luogo → codici commerciali di località UN/LOCODE                                                       |
| [`@mailwoman/nuts-lookup`](./packages/nuts-lookup)             | Coordinata UE → regioni statistiche NUTS                                                               |
| [`@mailwoman/codex`](./packages/codex)                         | Formattatore di indirizzi postali (componenti → stringa per paese) + i dati di riferimento sottostanti |
| [`@mailwoman/mcp`](./packages/mcp)                             | Server MCP che espone parse/geocode/ricerca POI/esportazione OverpassQL agli agenti via stdio          |
| [`@mailwoman/poi-taxonomy`](./packages/poi-taxonomy)           | Lessico di categorie dietro il rilevamento query POI: snapshot tassonomia Overture + tabella sinonimi  |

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
cosa no. Finanziatori e sponsor possono consultare il nostro file leggibile automaticamente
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
scope `@mailwoman/*` che lo compongono. Inizia con [`CONTRIBUTING.md`](./CONTRIBUTING.md) per la mappa
di orientamento (workspace, cosa leggere dopo, pipeline di rilascio) e
[`docs/articles/`](./docs/articles/) per la documentazione di progetto.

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
