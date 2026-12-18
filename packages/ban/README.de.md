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
