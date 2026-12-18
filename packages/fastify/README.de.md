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
