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
