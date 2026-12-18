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

# @mailwoman/libpostal

Betreiben Sie eine libpostal-kompatible `/parse`- und `/expand`-HTTP-API über den neuronalen Adressparser von Mailwoman — ganz ohne C-Toolchain, nativen `libpostal`-Build oder Ortsverzeichnis.

Starten Sie den Server mit einem einzigen Befehl und richten Sie bestehende `libpostal`-HTTP-Clients direkt darauf aus.

## Schnellstart

```sh
npx @mailwoman/libpostal serve --port 8081
```

```sh
curl -s "http://localhost:8081/parse?query=1600+Pennsylvania+Ave+NW,+Washington+DC+20500"
# [
#   {"label":"house_number","value":"1600"},
#   {"label":"road","value":"Pennsylvania Ave NW"},
#   {"label":"city","value":"Washington"},
#   {"label":"state","value":"DC"},
#   {"label":"postcode","value":"20500"}
# ]
```

Oder installieren Sie das Paket in einem Node.js-Projekt:

```sh
npm install @mailwoman/libpostal @mailwoman/api-kit
```

## Endpunkte

| Endpunkt        | libpostal-Äquivalent                                        |
| --------------- | ----------------------------------------------------------- |
| `/`             | HTML-Startseite mit Endpunktverzeichnis und Beispielen      |
| `/parse`        | `parse_address` — geordnete `[{ label, value }]`-Paare      |
| `/expand`       | `expand_address` — deterministische normalisierte Varianten |
| `/openapi.json` | Aktuelles OpenAPI-3.1-Dokument                              |

Sowohl `/parse` als auch `/expand` akzeptieren `GET`-Abfragezeichenfolgen und `POST`-JSON-Bodies. `/parse` bildet die `ComponentTag`-Labels von Mailwoman über `COMPONENT_TO_LIBPOSTAL` auf libpostal-Labels (`street` → `road`, `locality` → `city`, `region` → `state`, …) ab.

Die Normalisierung von Mailwoman ist deterministisch; daher gibt `/expand` die ursprüngliche Eingabe zusammen mit ihren normalisierten und ausgeschriebenen Abkürzungsformen zurück statt der probabilistischen Mehrfachhypothesen von libpostal.

## In den eigenen Server einbetten

`createLibpostalApp` gibt eine standardkonforme `fetch`-Hono-App zurück, bereit für Node.js, Cloudflare Workers, Deno oder Bun:

```ts
import { serveNode } from "@mailwoman/api-kit"
import { createLibpostalApp, type LibpostalEngine } from "@mailwoman/libpostal"

const engine: LibpostalEngine = {
	async parse(query) {
		/* return [{ classification, value }] from your parser */
	},
}

const app = createLibpostalApp(engine)
serveNode({ fetch: app.fetch, port: 8081, hostname: "0.0.0.0" })
```

Standardmäßig ist permissives CORS (`Access-Control-Allow-Origin: *`) für Browser-Clients aktiviert. Deaktivieren Sie es mit `--no-cors` (oder `createLibpostalApp(engine, { cors: false })`), wenn ein Reverse-Proxy CORS verwaltet.

## Daten-Provenienz

Da libpostal Zerlegungen und Expansionen ohne Koordinaten zurückgibt, liest `@mailwoman/libpostal` keine Adresspunkt-Ebenen und liefert keine OpenStreetMap-Daten aus. Für Geokodierungsschnittstellen mit Provenienz- und Quellenangabenfeldern siehe die [Referenz zu HTTP-Schnittstellen](https://mailwoman.post/reference/http).

## Lizenz

Dual lizenziert unter `AGPL-3.0-only OR LicenseRef-Commercial`. Eine kommerzielle Lizenz befreit von den AGPL-Verpflichtungen zur Quellcode-Weitergabe — siehe [mailwoman.post/license](https://mailwoman.post/license).
