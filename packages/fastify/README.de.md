<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-active.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/fastify

Fügen Sie jeder Fastify-5-Anwendung mit einer einzigen Plugin-Registrierung lokales Adressparsing, Geokodierung und POI-Suche hinzu — ganz ohne externen Geokodierungsdienst.

Registrieren Sie `@mailwoman/fastify`, um die Routen `/parse`, `/geocode`, `/poi` und `/health` passend zu [`@mailwoman/api`](https://www.npmjs.com/package/@mailwoman/api) einzubinden, ergänzt um einen typisierten `fastify.mailwoman`-Decorator für direkte programmatische Aufrufe.

## Installation

```sh
npm install @mailwoman/fastify fastify
```

## Schnellstart

```ts
import mailwomanFastify from "@mailwoman/fastify"
import Fastify from "fastify"

const app = Fastify()
await app.register(mailwomanFastify, {
	prefix: "/geo",
	candidateDatabasePath: "/data/wof/candidate.db",
})
await app.listen({ port: 8080 })
```

```sh
curl -sX POST http://localhost:8080/geo/geocode \
  -H "content-type: application/json" \
  -d '{"address":"350 5th Ave, New York, NY 10118"}'
```

## Routen

Jede Route teilt sich die Anfrage- und Antwortschemas mit `@mailwoman/api`:

| Route           | Body / Query               | Antwort                                                                                   |
| --------------- | -------------------------- | ----------------------------------------------------------------------------------------- |
| `POST /parse`   | `{ address, input_mode? }` | Geparste Komponenten und Strukturbaum (`debug` ist `null`)                                |
| `GET /parse`    | `?address=`                | Identisch mit `POST /parse`                                                               |
| `POST /geocode` | `{ address, input_mode? }` | `GeocodeResult` (Koordinate, Auflösungsstufe, Verwaltungshierarchie, gerankte Kandidaten) |
| `POST /poi`     | `{ query }`                | POI-Intention und Ergebnisse (`501`, wenn `poiDatabasePath` nicht gesetzt ist)            |
| `GET /health`   | —                          | `{ status, uptime_s, version }`                                                           |

Fehlende oder leere `address`- oder `query`-Eingaben antworten mit `400 { error, detail }`.

## Programmatischer Decorator

Rufen Sie dieselbe Engine direkt an beliebiger Stelle in Ihren Fastify-Handlern auf:

```ts
const parsed = await app.mailwoman.parse("350 5th Ave, New York, NY 10118")
const geo = await app.mailwoman.geocode("Paris", { defaultCountry: "US" })
const poi = await app.mailwoman.poi("coffee near Union Square")
```

`geocode(text, options?)` akzeptiert Optionen pro Aufruf:

| Option           | Typ                                         | Wirkung                                                          |
| ---------------- | ------------------------------------------- | ---------------------------------------------------------------- |
| `inputMode`      | `"auto"`, `"formatted"` oder `"fragmented"` | Eingaberegister, das beim Parsing verwendet wird                 |
| `bias`           | `Array<{ lat, lon, weight? }>`              | Punkte, in deren Nähe der Resolver Kandidaten bevorzugt          |
| `parentPlace`    | `{ id, source, strength }`                  | Übergeordneter Ort, der jede Abfrage für diesen Aufruf eingrenzt |
| `defaultCountry` | ISO-3166-1-Alpha-2-Code                     | Länderfilter, der auf diesen einzelnen Aufruf beschränkt ist     |

## Plugin-Optionen

Das Plugin initialisiert seine Engine erst bei der ersten Anfrage und schließt sie automatisch beim Herunterfahren von Fastify.

| Option                  | Typ                | Zweck                                                                                                                       |
| ----------------------- | ------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| `candidateDatabasePath` | `string`           | Pfad zu `candidate.db`. Aktiviert vollständige Geokodierungssitzungen über installierte Layer unter `$MAILWOMAN_DATA_ROOT`  |
| `resolveDatabasePath`   | `string`           | WOF-Verwaltungsdatenbank als Fallback, wenn kein Kandidaten-Gazetteer auflöst                                               |
| `poiDatabasePath`       | `string`           | Pfad zu `poi.db`. Aktiviert `POST /poi` und `app.mailwoman.poi`                                                             |
| `locale`                | `string`           | Legt eine Gewichte-Locale für diese Registrierung fest (für mehrere Locales unter getrennten Präfixen doppelt registrieren) |
| `prefix`                | `string`           | Routenpräfix wie `"/geo"`                                                                                                   |
| `pipeline`              | `InjectedPipeline` | Vorgefertigte Parse-Funktion oder Test-Double. Überspringt das Laden der Gewichte. Sie verwalten deren Lebenszyklus         |

Wenn sowohl `candidateDatabasePath` als auch `resolveDatabasePath` weggelassen werden, läuft das Plugin nur mit Modellgewichten: `/parse` funktioniert offline und `/geocode` gibt geparste Komponenten mit `lat` und `lon` gleich `null` zurück.

## Lizenz

Doppelt lizenziert unter `AGPL-3.0-only OR LicenseRef-Commercial`. Eine kommerzielle Lizenz hebt die AGPL-Pflicht zur Offenlegung des Quellcodes auf — siehe [mailwoman.post/license](https://mailwoman.post/license).
