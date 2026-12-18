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
