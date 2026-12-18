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
