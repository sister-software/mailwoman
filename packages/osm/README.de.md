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

# @mailwoman/osm

Erstellen und abfragen Sie länderspezifische OpenStreetMap-Adresspunkt-Datenbanken mit Gebäudedach-Genauigkeit lokal aus Geofabrik-`.osm.pbf`-Auszügen. Dieses Paket enthält ausschließlich Code und liefert keinerlei OpenStreetMap-Datenbytes aus.

## Installation

```sh
npm install mailwoman @mailwoman/osm
```

Erfordert Node.js `^24.22.3 || >=26.13.1`. Das Erstellen von Datenbanken aus `.osm.pbf`-Auszügen erfordert außerdem GDAL (`ogr2ogr`) in Ihrem `PATH`.

## Schnellstart

Erstellen und aktivieren Sie eine lokale Länderdatenbank über die [`mailwoman`](https://www.npmjs.com/package/mailwoman)-CLI:

```sh
# Preview the Geofabrik extract, country outline, and output paths without writing
mailwoman data build osm-address-points --countries NZ --dry-run

# Download, build, validate, and activate the extract for New Zealand
mailwoman data build osm-address-points --countries NZ --activate

# Extract one country clipped from a regional Geofabrik file
mailwoman data build osm-address-points --countries DE --region europe/dach --activate
```

Öffnen Sie lokal erstellte Auszüge programmatisch mit `OSMRegionDatabaseProvider`:

```ts
import { OSMRegionDatabaseProvider } from "@mailwoman/osm"
import { PathBuilder } from "path-ts"

const dataRoot = new PathBuilder("/path/to/mailwoman-data")
using provider = await OSMRegionDatabaseProvider.create(dataRoot)

const { addressPoints } = provider.for("NZ")
```

## Funktionen

- **Adresspunkt-basierte Extraktion:** Schreibt exakte `addr:housenumber`-Knotenkoordinaten und Zentroide von Gebäudepolygonen, ohne jemals Hausnummernbereiche aus verstreuten Punkten zu synthetisieren.
- **Begrenzter LRU-Handle-Cache:** `OSMRegionDatabaseProvider` hält bis zu 16 geöffnete Länder-Handles (`maxOpenFiles`) mit einem 8 MiB großen SQLite-Seiten-Cache pro Datei (`cacheSizeKiB`) vor und schließt verdrängte Handles synchron.
- **Gebietsschema-konforme Straßennormalisierung:** Unterstützt sprach- und gebietsschema-spezifische Straßennamen-Normalisierung für `AU`, `CA`, `DE`, `FR`, `GB`, `ID`, `NL`, `NZ`, `PK`, `PL` und `VN` (`streetLocaleForOSMCountry`, `supportedOSMCountries`).
- **Zuschnitt auf Landesgrenzen:** Schneidet regionale Geofabrik-Auszüge auf ADM0-Grenzen zu, damit Grenzorte aus Nachbarländern nicht in die Datenbank eines Landes gelangen.
- **Lizenzrichtlinien-Prüfungen:** Übergeben Sie einen `admit`-Callback an `OSMRegionDatabaseProvider.create` oder setzen Sie `MAILWOMAN_DATA_POLICY=no-share-alike`, um Share-Alike-Datenbanken beim Start abzulehnen.

## OpenStreetMap-ODbL-Abgrenzung und Nachweis

OpenStreetMap-Daten werden unter der [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/) (ODbL) veröffentlicht.

- **Reines Code-npm-Paket:** Dieses Paket enthält keine OpenStreetMap-Auszüge, Datenbanken oder Testdaten. Gemäß ODbL Abschnitt 2.3(a) bleibt die zum Erstellen oder Lesen einer Datenbank verwendete Software unter der Code-Lizenz von Mailwoman.
- **Lokale abgeleitete Datenbanken:** Jede erstellte Datenbank ist eine OpenStreetMap-Derivative-Database, die auf Ihrem Rechner aus einem von Ihnen heruntergeladenen Geofabrik-Auszug erzeugt wird. Mailwoman veröffentlicht keine vorgefertigten OpenStreetMap-Datenbanken, und der Kern-Gazetteer von Mailwoman enthält keine OpenStreetMap-Daten.
- **Namensnennung und Share-Alike-Pflichten:** Wenn Sie eine erstellte OpenStreetMap-Datenbank oder einen darauf basierenden öffentlichen Geokodierungsdienst öffentlich nutzen, nennen Sie `© OpenStreetMap contributors` mit einem Link auf [openstreetmap.org/copyright](https://www.openstreetmap.org/copyright) und erfüllen Sie die ODbL-Abschnitte 4.4 und 4.6. Jede erstellte Datenbank speichert `ODbL-1.0`, ihre Quell-URL und ihren SHA-256-Hash in `layer_manifest`. Ausführliche Hinweise finden Sie im [OpenStreetMap-Attributionsleitfaden](https://mailwoman.post/resources/osm/attribution).

## Lizenz

Dual lizenziert unter `AGPL-3.0-only OR LicenseRef-Commercial`. Eine kommerzielle Lizenzierung entbindet von den AGPL-Quellcode-Weitergabepflichten — siehe [mailwoman.post/license](https://mailwoman.post/license).
