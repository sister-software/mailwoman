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

# @mailwoman/nominatim

Betreiben Sie eine Nominatim-kompatible HTTP-API für Vorwärts- und Rückwärts-Geokodierung über Mailwoman — ganz ohne PostgreSQL und ohne `osm2pgsql`-Importe.

Richten Sie beliebige bestehende Nominatim-Clients (`geopy`, Leaflet, eigener HTTP-Code) auf `@mailwoman/nominatim` und erhalten Sie strukturierte Geokodierung sowie umfangreiche Annotationen im OpenCage-Stil direkt einsatzbereit.

## Schnellstart

Laden Sie das weltweite Ortsverzeichnis einmalig herunter und starten Sie anschließend den Server:

```sh
MAILWOMAN_DATA_ROOT="${MAILWOMAN_DATA_ROOT:-/tmp/mailwoman-data}" \
  npx mailwoman data pull places

MAILWOMAN_DATA_ROOT="${MAILWOMAN_DATA_ROOT:-/tmp/mailwoman-data}" \
  npx @mailwoman/nominatim serve --port 8080
```

Fragen Sie ihn von einem beliebigen Nominatim-Client aus ab:

```python
from geopy.geocoders import Nominatim

geo = Nominatim(domain="localhost:8080", scheme="http")
geo.geocode("1600 Pennsylvania Ave NW, Washington DC", addressdetails=True)
geo.reverse((38.8977, -77.0365))
```

Oder installieren Sie das Paket in einem Node.js-Projekt:

```sh
npm install @mailwoman/nominatim @mailwoman/api-kit
```

## Endpunkte

| Endpunkt        | Verhalten                                                    | Status    |
| --------------- | ------------------------------------------------------------ | --------- |
| `/`             | HTML-Startseite mit Endpunktverzeichnis und Beispielabfragen | verfügbar |
| `/search`       | Freitext-`q`- und strukturierte Vorwärts-Geokodierung        | verfügbar |
| `/reverse`      | Punkt-in-Polygon-Rückwärts-Geokodierung über `lat`/`lon`     | verfügbar |
| `/status`       | Zustandsprüfung und eingebettete Datenbank-Build-Daten       | verfügbar |
| `/openapi.json` | Aktuelles OpenAPI-3.1-Dokument                               | verfügbar |
| `/lookup`       | Auflösung bekannter Orts-IDs                                 | geplant   |

`addressdetails=1` löst bei Vorhandensein bis hinunter zu `house_number` und `road` auf. Benötigen Sie Autovervollständigung während der Eingabe? Kombinieren Sie dieses Paket mit [`@mailwoman/photon`](https://www.npmjs.com/package/@mailwoman/photon).

## In den eigenen Server einbetten

`@mailwoman/nominatim` ist engine-agnostisch und stellt eine standardkonforme `fetch`-Hono-App bereit:

```ts
import { serveNode } from "@mailwoman/api-kit"
import { createNominatimApp, type NominatimEngine } from "@mailwoman/nominatim"

const engine: NominatimEngine = {/* search, reverse, lookup, status — backed by your Mailwoman pipeline */}

const app = createNominatimApp(engine)
serveNode({ fetch: app.fetch, port: 8080, hostname: "0.0.0.0" })
```

Standardmäßig ist permissives CORS (`Access-Control-Allow-Origin: *`) für Browser-Clients aktiviert. Übergeben Sie `--no-cors` (oder `createNominatimApp(engine, { cors: false })`), wenn ein Reverse-Proxy die CORS-Header verwaltet.

## Umfangreiche Annotationen und Datenaktualität

- **`annotations` im OpenCage-Stil:** Enthält DMS, MGRS, Geohash, Maidenhead, Mercator-Koordinaten, Sonnenzeiten, Qibla-Richtung, Flagge, Ländervorwahl und Währung sowie IANA-Zeitzone, UN/LOCODE und EU-NUTS-Codes, sofern die zugehörigen Pakete installiert sind.
- **Integrierte `/status`-Provenienz:** Meldet `data_updated` aus dem versiegelten `layer_manifest` jeder Datenbank zusammen mit einem nativen `mailwoman.artifacts`-Inventar, sodass Sie jederzeit die genauen Build-Daten kennen.
- **Koordinaten-Provenienz und OSM-Quellenangabe:** Adresspunkt-Ergebnisse enthalten `mailwoman.coordinate_source`. Wenn ein Betreiber lokale OpenStreetMap-Ebenen unter `$MAILWOMAN_DATA_ROOT/db/osm/` einbindet, fügen betroffene Ergebnisse automatisch die ODbL-Quellenangabe an `licence` an. Bereitstellungen ohne OSM-Ebenen geben niemals OSM-Daten oder -Quellenangaben aus. Weitere Informationen finden Sie in der [Referenz zu HTTP-Schnittstellen](https://mailwoman.post/reference/http).

## Lizenz

Dual lizenziert unter `AGPL-3.0-only OR LicenseRef-Commercial`. Eine kommerzielle Lizenz befreit von den AGPL-Verpflichtungen zur Quellcode-Weitergabe — siehe [mailwoman.post/license](https://mailwoman.post/license).
