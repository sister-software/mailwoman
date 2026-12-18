<p align="center">
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/sqlite/README.md"><img src="https://mailwoman.post/img/badges/lang-en-active.svg" alt="English"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/sqlite/README.de.md"><img src="https://mailwoman.post/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/sqlite/README.es.md"><img src="https://mailwoman.post/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/sqlite/README.fr.md"><img src="https://mailwoman.post/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/sqlite/README.it.md"><img src="https://mailwoman.post/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/sqlite/README.pt-BR.md"><img src="https://mailwoman.post/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/sqlite/README.ar.md"><img src="https://mailwoman.post/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/sqlite/README.zh-Hans.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/sqlite/README.zh-Hant.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/sqlite/README.ja.md"><img src="https://mailwoman.post/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/sqlite/README.ko.md"><img src="https://mailwoman.post/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/sqlite

A typed [Kysely](https://kysely.dev/) client over Node.js's built-in `node:sqlite`, paired with an atomic build-and-seal lifecycle for read-only database artifacts.

## Install

```sh
npm install @mailwoman/sqlite
```

Requires Node.js `^24.22.3 || >=26.13.1`.

## Quick start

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

Pass a file path to `new DatabaseClient<PlacesDatabase>(path)` for a persistent database, or use `DatabaseClient.temp()` for an in-memory connection.

## Open built artifacts

Open read-only database artifacts with `openBuiltClient`:

```ts
import { openBuiltClient } from "@mailwoman/sqlite/sealed"

using db = await openBuiltClient<PlacesDatabase>("/data/places.db")
const places = await db.selectFrom("places").selectAll().execute()
```

`openBuiltClient` opens read-only by default. Pass `{ write: true }` when writing to an unsealed staging file. Sealed artifacts reject writes with `SealedArtifactError`. Always manage the returned client with `using`, because `Symbol.dispose` closes the connection synchronously.

## Build and seal atomically

Use `buildSealedArtifact()` from `@mailwoman/sqlite/sealed/build` to construct replacement databases without exposing half-written files:

1. Ingest rows into a temporary staging database beside the destination.
2. Run your `finish` callback to build indexes, write metadata, and verify rows.
3. Vacuum, checkpoint the write-ahead log, set permissions to `0444`, and swap the finished file into place.

## Direct SQLite primitives

Alongside Kysely's typed query and schema builders, `DatabaseClient` exposes `exec()` for pragmas and virtual tables, `prepare()` for synchronous prepared statements, and `function()` for registering custom SQLite functions. Additional subpaths provide batched writes (`./batched`), schema introspection (`./introspection`), and the `SQLiteLookup` base class (`./lookup`).

## Related

- [`@mailwoman/resolver-wof-sqlite`](https://www.npmjs.com/package/@mailwoman/resolver-wof-sqlite) — Who's On First SQLite lookups built on this client
- [Mailwoman documentation](https://mailwoman.post)

## License

Dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`. Commercial licensing waives AGPL source-sharing obligations — see [mailwoman.post/license](https://mailwoman.post/license).
