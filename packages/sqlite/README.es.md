<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-active.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/sqlite

Un cliente tipado de [Kysely](https://kysely.dev/) sobre el módulo integrado `node:sqlite` de Node.js, acompañado de un ciclo de vida atómico de construcción y sellado para artefactos de bases de datos de solo lectura.

## Instalación

```sh
npm install @mailwoman/sqlite
```

Requiere Node.js `^24.22.3 || >=26.13.1`.

## Inicio rápido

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

Pasa una ruta de archivo a `new DatabaseClient<PlacesDatabase>(path)` para una base de datos persistente, o usa `DatabaseClient.temp()` para una conexión en memoria.

## Abrir artefactos compilados

Abre artefactos de base de datos de solo lectura con `openBuiltClient`:

```ts
import { openBuiltClient } from "@mailwoman/sqlite/sealed"

using db = await openBuiltClient<PlacesDatabase>("/data/places.db")
const places = await db.selectFrom("places").selectAll().execute()
```

`openBuiltClient` abre en modo de solo lectura de forma predeterminada. Pasa `{ write: true }` al escribir en un archivo de preparación sin sellar. Los artefactos sellados rechazan las escrituras con `SealedArtifactError`. Gestiona siempre el cliente devuelto con `using`, ya que `Symbol.dispose` cierra la conexión de forma síncrona.

## Construir y sellar atómicamente

Usa `buildSealedArtifact()` desde `@mailwoman/sqlite/sealed/build` para construir bases de datos de reemplazo sin exponer archivos escritos a medias:

1. Inserta las filas en una base de datos temporal de preparación junto al destino.
2. Ejecuta tu callback `finish` para crear índices, escribir metadatos y verificar las filas.
3. Ejecuta vacuum, realiza el checkpoint del registro write-ahead, establece los permisos en `0444` y sustituye atómicamente el archivo terminado en su ubicación final.

## Primitivas directas de SQLite

Junto con los constructores tipados de consultas y esquemas de Kysely, `DatabaseClient` expone `exec()` para pragmas y tablas virtuales, `prepare()` para sentencias preparadas síncronas y `function()` para registrar funciones personalizadas de SQLite. Las subrutas adicionales ofrecen escrituras por lotes (`./batched`), introspección de esquemas (`./introspection`) y la clase base `SQLiteLookup` (`./lookup`).

## Relacionados

- [`@mailwoman/resolver-wof-sqlite`](https://www.npmjs.com/package/@mailwoman/resolver-wof-sqlite) — búsquedas SQLite de Who's On First construidas sobre este cliente
- [Documentación de Mailwoman](https://mailwoman.post)

## Licencia

Con doble licencia bajo `AGPL-3.0-only OR LicenseRef-Commercial`. La licencia comercial exime de las obligaciones de compartición de código fuente de AGPL — consulta [mailwoman.post/license](https://mailwoman.post/license).
