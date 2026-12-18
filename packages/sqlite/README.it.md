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

# @mailwoman/sqlite

Un client tipizzato [Kysely](https://kysely.dev/) sopra il modulo integrato `node:sqlite` di Node.js, abbinato a un ciclo di vita atomico di costruzione e sigillatura per artefatti di database in sola lettura.

## Installazione

```sh
npm install @mailwoman/sqlite
```

Richiede Node.js `^24.22.3 || >=26.13.1`.

## Avvio rapido

```ts
import { DatabaseClient } from "@mailwoman/sqlite/client"

interface PlacesDatabase {
	places: { id: number; name: string }
}

using db = DatabaseClient.temp<PlacesDatabase>()

await db.schema
	.createTable("places")
	.addColumn("id", "integer", (col) => col.primaryKey())
	.addColumn("name", "text", (col) => col.notNull())
	.execute()

await db.insertInto("places").values({ id: 1, name: "Paris" }).execute()
const place = await db.selectFrom("places").selectAll().where("id", "=", 1).executeTakeFirst()
console.log(place?.name) // "Paris"
```

Passa un percorso di file a `new DatabaseClient<PlacesDatabase>(path)` per un database persistente, oppure usa `DatabaseClient.temp()` per una connessione in memoria.

## Aprire artefatti compilati

Apri gli artefatti di database in sola lettura con `openBuiltClient`:

```ts
import { openBuiltClient } from "@mailwoman/sqlite/sealed"

using db = await openBuiltClient<PlacesDatabase>("/data/places.db")
const places = await db.selectFrom("places").selectAll().execute()
```

`openBuiltClient` apre in sola lettura per impostazione predefinita. Passa `{ write: true }` quando scrivi su un file di staging non sigillato. Gli artefatti sigillati rifiutano le scritture con `SealedArtifactError`. Gestisci sempre il client restituito con `using`, perché `Symbol.dispose` chiude la connessione in modo sincrono.

## Costruire e sigillare atomicamente

Usa `buildSealedArtifact()` da `@mailwoman/sqlite/sealed/build` per costruire database sostitutivi senza esporre file scritti a metà:

1. Inserisci le righe in un database temporaneo di staging accanto alla destinazione.
2. Esegui il callback `finish` per creare indici, scrivere metadati e verificare le righe.
3. Esegui il vacuum, fai il checkpoint del write-ahead log, imposta i permessi a `0444` e sostituisci atomicamente il file completato nella posizione finale.

## Primitive SQLite dirette

Accanto ai builder tipizzati di query e schemi di Kysely, `DatabaseClient` espone `exec()` per pragma e tabelle virtuali, `prepare()` per istruzioni preparate sincrone e `function()` per registrare funzioni SQLite personalizzate. Ulteriori sottopercorsi forniscono scritture in batch (`./batched`), introspezione dello schema (`./introspection`) e la classe base `SQLiteLookup` (`./lookup`).

## Correlati

- [`@mailwoman/resolver-wof-sqlite`](https://www.npmjs.com/package/@mailwoman/resolver-wof-sqlite) — ricerche SQLite Who's On First costruite su questo client
- [Documentazione di Mailwoman](https://mailwoman.post)

## Licenza

Doppia licenza `AGPL-3.0-only OR LicenseRef-Commercial`. La licenza commerciale esonera dagli obblighi di condivisione del codice sorgente dell'AGPL — consulta [mailwoman.post/license](https://mailwoman.post/license).
