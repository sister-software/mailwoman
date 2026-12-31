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
