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

# @mailwoman/photon

Stellen Sie über Mailwoman eine Photon-kompatible API für Autovervollständigung und Rückwärts-Geokodierung mit GeoJSON-`FeatureCollection`-Antworten bereit — ganz ohne Elasticsearch.

Setzen Sie `@mailwoman/photon` hinter Kartensuch-Widgets wie `leaflet-control-geocoder` oder [`@mailwoman/maplibre-geocoder`](https://www.npmjs.com/package/@mailwoman/maplibre-geocoder) ein oder kombinieren Sie das Paket mit [`@mailwoman/nominatim`](https://www.npmjs.com/package/@mailwoman/nominatim) für strukturierte Abfragen.

## Schnellstart

Laden Sie das weltweite Ortsverzeichnis einmalig herunter und starten Sie anschließend den Server:

```sh
MAILWOMAN_DATA_ROOT="${MAILWOMAN_DATA_ROOT:-/tmp/mailwoman-data}" \
  npx mailwoman data pull places

MAILWOMAN_DATA_ROOT="${MAILWOMAN_DATA_ROOT:-/tmp/mailwoman-data}" \
  npx @mailwoman/photon serve --port 2322
```

Testen Sie Vorwärts- und Rückwärtsabfragen direkt:

```sh
curl "http://localhost:2322/api?q=1600+penn&limit=5&lat=38.9&lon=-77"
curl "http://localhost:2322/reverse?lat=38.8977&lon=-77.0365"
```

Möchten Sie es vor dem Self-Hosting ausprobieren? Testen Sie den gehosteten Test-Endpunkt unter [https://photon.mailwoman.post](https://photon.mailwoman.post).

Oder installieren Sie das Paket in einem Node.js-Projekt:

```sh
npm install @mailwoman/photon @mailwoman/api-kit
```

## Endpunkte

| Endpunkt        | Verhalten                                                             |
| --------------- | --------------------------------------------------------------------- |
| `/`             | HTML-Startseite mit Endpunktverzeichnis und Beispielabfragen          |
| `/api`          | Vorwärts- und Type-Ahead-Geokodierung als GeoJSON-`FeatureCollection` |
| `/reverse`      | Rückwärtsabfrage nach `lat`/`lon` als GeoJSON-`FeatureCollection`     |
| `/openapi.json` | Aktuelles OpenAPI-3.1-Dokument                                        |

Abfragen laufen über die FST-Autovervollständigungsschicht und die Parse-then-Resolve-Pipeline von Mailwoman.

## In den eigenen Server einbetten

`@mailwoman/photon` stellt eine standardkonforme `fetch`-Hono-App bereit:

```ts
import { serveNode } from "@mailwoman/api-kit"
import { createPhotonApp, type PhotonEngine } from "@mailwoman/photon"

const engine: PhotonEngine = {/* search, reverse — backed by your Mailwoman pipeline */}

const app = createPhotonApp(engine)
serveNode({ fetch: app.fetch, port: 2322, hostname: "0.0.0.0" })
```

Standardmäßig ist permissives CORS (`Access-Control-Allow-Origin: *`) für Browser-Kartenwidgets aktiviert. Schalten Sie es mit `--no-cors` (oder `createPhotonApp(engine, { cors: false })`) ab, wenn ein Reverse-Proxy die CORS-Header verwaltet.

## Koordinaten-Provenienz und OSM-Quellenangabe

Primäre Features, die aus einem Adresspunkt- oder Straßeninterpolationsregister aufgelöst wurden, enthalten die Eigenschaft `mailwoman.coordinate_source`. Wenn ein Betreiber lokale OpenStreetMap-Ebenen unter `$MAILWOMAN_DATA_ROOT/db/osm/` einbindet, enthalten betroffene Features zusätzlich `mailwoman.attribution` (`© OpenStreetMap contributors, ODbL 1.0, https://www.openstreetmap.org/copyright`) für Quellenangaben in Kartensteuerelementen. Bereitstellungen ohne OSM-Ebenen geben niemals OSM-Daten oder -Quellenangaben aus. Weitere Informationen finden Sie in der [Referenz zu HTTP-Schnittstellen](https://mailwoman.post/reference/http).

## Lizenz

Dual lizenziert unter `AGPL-3.0-only OR LicenseRef-Commercial`. Eine kommerzielle Lizenz befreit von den AGPL-Verpflichtungen zur Quellcode-Weitergabe — siehe [mailwoman.post/license](https://mailwoman.post/license).
