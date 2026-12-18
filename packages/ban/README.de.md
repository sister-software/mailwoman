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

# @mailwoman/ban

Fügt Mailwoman gebäudegenaue Adresspunkte für ganz Frankreich aus dem offiziellen Register Base Adresse Nationale (BAN) hinzu. Dieses Paket stellt den SQLite-Extrakt-Reader für den Geocoder von Mailwoman sowie ein Streaming-Ingestion-SDK bereit, das nationale Datenbanken aus offenen CSV-Auszügen der Regierung erstellt.

## Installation

```sh
npm install @mailwoman/ban
```

Erfordert Node.js `^24.22.3 || >=26.13.1`.

## Schnellstart

```ts
import { BANRegionDatabaseProvider } from "@mailwoman/ban"
import { PathBuilder } from "path-ts"

const dataRoot = new PathBuilder("/path/to/mailwoman-data")
using provider = await BANRegionDatabaseProvider.create(dataRoot)

const { addressPoints } = provider.for("FR")
```

Rufen Sie `BANRegionDatabaseProvider.create(dataRoot)` einmal beim Start auf, damit der Provider die auf der Festplatte liegenden Extrakte asynchron prüft und `provider.for(country)` während des Geocodings synchron beantwortet.

## Abdeckung und Funktionen

- **Landesweite Abdeckung für Frankreich:** Deckt das französische Mutterland (`FR`) und seine fünf Überseedépartements (`GP`, `MQ`, `GF`, `RE`, `YT`) anhand von rund 26 Millionen offiziellen BAN-Datensätzen ab.
- **Gebäude- und Straßenebenen:** Öffnet `address-points-fr.db` für exakte Hausnummernabfragen und optional `street-centroids-fr.db` für reine Straßenabfragen.
- **Locale-abgestimmte Straßenschlüssel:** Exportiert `banExtractCountryFor`, `streetLocaleForBANCountry` und `supportedBANCountries`, damit die Normalisierung bei Erstellung und Abfrage konsistent bleibt.
- **CSV-Ingestion-SDK:** `@mailwoman/ban/sdk/*` verarbeitet semikolongetrennte `adresses-<dept>.csv`- und `.csv.gz`-Dateien zeilenweise im Streaming ohne externe Datenbankwerkzeuge, bewahrt `lieu-dit`-Namen und versiegelt die erzeugte Datenbank schreibgeschützt.

## BAN-Quelldateien beziehen

Laden Sie die aktuellen CSV-Auszüge pro Département mit der [`mailwoman`](https://www.npmjs.com/package/mailwoman)-CLI herunter:

```sh
mailwoman corpus fetch ban
```

Die erstellten Datenbanken liegen neben dem Gazetteer von Mailwoman unter `$MAILWOMAN_DATA_ROOT/db/ban/` und haben bei der Auflösung Vorrang vor OpenStreetMap-Extrakten der Community.

## Datenquellenangabe

Dieses npm-Paket enthält ausschließlich Code und keine BAN-Daten. Die BAN-Daten werden von der französischen Regierung (`adresse.data.gouv.fr`) unter der **Licence Ouverte / Open Licence 2.0 (Etalab)** veröffentlicht, die eine kommerzielle und nicht-kommerzielle Weiterverwendung ohne Share-Alike-Pflichten erlaubt. Zeigen Sie diesen Hinweis an, wenn Ergebnisse aus einer BAN-Datenbank dargestellt werden:

> © les contributeurs de la Base Adresse Nationale (adresse.data.gouv.fr)

## Lizenz

Doppellizenziert unter `AGPL-3.0-only OR LicenseRef-Commercial`. Eine kommerzielle Lizenz entbindet von den AGPL-Quellcode-Offenlegungspflichten — siehe [mailwoman.post/license](https://mailwoman.post/license).
