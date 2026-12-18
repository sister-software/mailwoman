<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-1d40bc?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/sqlite

Ein typisierter [Kysely](https://kysely.dev/)-Client auf Basis des integrierten Node.js-Moduls `node:sqlite`, kombiniert mit einem atomaren Build-und-Versiegelungs-Lebenszyklus für schreibgeschützte Datenbank-Artefakte.

## Installation

```sh
npm install @mailwoman/sqlite
```

Erfordert Node.js `^24.22.3 || >=26.13.1`.

## Schnellstart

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

Übergeben Sie einen Dateipfad an `new DatabaseClient<PlacesDatabase>(path)` für eine persistente Datenbank oder verwenden Sie `DatabaseClient.temp()` für eine In-Memory-Verbindung.

## Erstellte Artefakte öffnen

Öffnen Sie schreibgeschützte Datenbank-Artefakte mit `openBuiltClient`:

```ts
import { openBuiltClient } from "@mailwoman/sqlite/sealed"

using db = await openBuiltClient<PlacesDatabase>("/data/places.db")
const places = await db.selectFrom("places").selectAll().execute()
```

`openBuiltClient` öffnet standardmäßig schreibgeschützt. Übergeben Sie `{ write: true }`, wenn Sie in eine unversiegelte Staging-Datei schreiben möchten. Versiegelte Artefakte lehnen Schreibzugriffe mit `SealedArtifactError` ab. Verwalten Sie den zurückgegebenen Client stets mit `using`, da `Symbol.dispose` die Verbindung synchron schließt.

## Atomar erstellen und versiegeln

Verwenden Sie `buildSealedArtifact()` aus `@mailwoman/sqlite/sealed/build`, um Ersatzdatenbanken zu erstellen, ohne halb geschriebene Dateien sichtbar zu machen:

1. Laden Sie Zeilen in eine temporäre Staging-Datenbank neben dem Zielpfad.
2. Führen Sie Ihren `finish`-Callback aus, um Indizes zu erstellen, Metadaten zu schreiben und Zeilen zu prüfen.
3. Führen Sie `VACUUM` aus, schreiben Sie das Write-Ahead-Log per Checkpoint zurück, setzen Sie die Dateirechte auf `0444` und tauschen Sie die fertige Datei atomar an den Zielort ein.

## Direkte SQLite-Primitive

Neben den typisierten Abfrage- und Schema-Buildern von Kysely stellt `DatabaseClient` die Methoden `exec()` für Pragmas und virtuelle Tabellen, `prepare()` für synchrone vorbereitete Anweisungen und `function()` zum Registrieren benutzerdefinierter SQLite-Funktionen bereit. Zusätzliche Unterpfade bieten gebündelte Schreibvorgänge (`./batched`), Schema-Introspektion (`./introspection`) und die Basisklasse `SQLiteLookup` (`./lookup`).

## Verwandte Pakete

- [`@mailwoman/resolver-wof-sqlite`](https://www.npmjs.com/package/@mailwoman/resolver-wof-sqlite) — Who's On First-SQLite-Lookups auf Basis dieses Clients
- [Mailwoman-Dokumentation](https://mailwoman.post)

## Lizenz

Doppellizenziert unter `AGPL-3.0-only OR LicenseRef-Commercial`. Eine kommerzielle Lizenz entbindet von den AGPL-Verpflichtungen zur Quellcode-Weitergabe — siehe [mailwoman.post/license](https://mailwoman.post/license).
