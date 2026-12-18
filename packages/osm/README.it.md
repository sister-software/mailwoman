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

# @mailwoman/osm

Costruisci e interroga localmente database per singolo paese dei punti di indirizzo OpenStreetMap a livello di edificio da estratti `.osm.pbf` di Geofabrik. Questo pacchetto contiene esclusivamente codice e non distribuisce alcun byte di dati OpenStreetMap.

## Installazione

```sh
npm install mailwoman @mailwoman/osm
```

Richiede Node.js `^24.22.3 || >=26.13.1`. La costruzione di database da estratti `.osm.pbf` richiede inoltre GDAL (`ogr2ogr`) nel proprio `PATH`.

## Avvio rapido

Costruisci e attiva un database locale per singolo paese tramite la CLI [`mailwoman`](https://www.npmjs.com/package/mailwoman):

```sh
# Preview the Geofabrik extract, country outline, and output paths without writing
mailwoman data build osm-address-points --countries NZ --dry-run

# Download, build, validate, and activate the extract for New Zealand
mailwoman data build osm-address-points --countries NZ --activate

# Extract one country clipped from a regional Geofabrik file
mailwoman data build osm-address-points --countries DE --region europe/dach --activate
```

Apri gli estratti costruiti localmente via codice con `OSMRegionDatabaseProvider`:

```ts
import { OSMRegionDatabaseProvider } from "@mailwoman/osm"
import { PathBuilder } from "path-ts"

const dataRoot = new PathBuilder("/path/to/mailwoman-data")
using provider = await OSMRegionDatabaseProvider.create(dataRoot)

const { addressPoints } = provider.for("NZ")
```

## Funzionalità

- **Estrazione incentrata sui punti di indirizzo:** Scrive le coordinate esatte dei nodi `addr:housenumber` e i centroidi dei poligoni degli edifici, senza mai sintetizzare intervalli di numeri civici da punti sparsi.
- **Cache LRU limitata per gli handle:** `OSMRegionDatabaseProvider` memorizza nella cache fino a 16 handle di paesi aperti (`maxOpenFiles`) con una cache di pagine SQLite da 8 MiB per file (`cacheSizeKiB`) e rilascia in modo sincrono gli handle rimossi.
- **Normalizzazione delle vie allineata alla locale:** Supporta la normalizzazione dei nomi stradali in base alla locale per `AU`, `CA`, `DE`, `FR`, `GB`, `ID`, `NL`, `NZ`, `PK`, `PL` e `VN` (`streetLocaleForOSMCountry`, `supportedOSMCountries`).
- **Ritaglio sui confini nazionali:** Ritaglia gli estratti regionali di Geofabrik lungo i confini ADM0 affinché i comuni di confine dei paesi vicini non entrino nel database di un paese.
- **Controlli sulle policy di licenza:** Passa una callback `admit` a `OSMRegionDatabaseProvider.create` o imposta `MAILWOMAN_DATA_POLICY=no-share-alike` per rifiutare all'avvio i database soggetti a share-alike.

## Confine ODbL e attribuzione di OpenStreetMap

I dati di OpenStreetMap sono pubblicati sotto la [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/) (ODbL).

- **Pacchetto npm di solo codice:** Questo pacchetto non contiene estratti, database o fixture di OpenStreetMap. Ai sensi della sezione 2.3(a) della ODbL, il software utilizzato per costruire o leggere un database rimane sotto la licenza del codice di Mailwoman.
- **Database derivati locali:** Ogni database costruito è un Derivative Database di OpenStreetMap creato sulla propria macchina a partire da un estratto Geofabrik scaricato dall'utente. Mailwoman non pubblica database OpenStreetMap precompilati e il gazetteer principale di Mailwoman non contiene dati OpenStreetMap.
- **Obblighi di attribuzione e share-alike:** Quando utilizzi pubblicamente un database OpenStreetMap costruito o un servizio pubblico di geocodifica basato su di esso, accredita `© OpenStreetMap contributors` con un link a [openstreetmap.org/copyright](https://www.openstreetmap.org/copyright) e rispetta le sezioni 4.4 e 4.6 della ODbL. Ogni database costruito registra `ODbL-1.0`, il proprio URL di origine e il digest SHA-256 in `layer_manifest`. Consulta la [guida all'attribuzione di OpenStreetMap](https://mailwoman.post/resources/osm/attribution) per tutti i dettagli.

## Licenza

Doppia licenza sotto `AGPL-3.0-only OR LicenseRef-Commercial`. La licenza commerciale elimina gli obblighi di condivisione del codice sorgente della AGPL — vedi [mailwoman.post/license](https://mailwoman.post/license).
