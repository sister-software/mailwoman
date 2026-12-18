<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-1d40bc?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/libpostal

Esegui una API HTTP `/parse` e `/expand` compatibile con libpostal sopra il parser neurale di indirizzi di Mailwoman, senza toolchain C, build nativa di `libpostal` o dizionario geografico.

Avvia il server con un solo comando e punta direttamente i client HTTP `libpostal` esistenti verso di esso.

## Avvio rapido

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

Oppure installalo in un progetto Node.js:

```sh
npm install @mailwoman/libpostal @mailwoman/api-kit
```

## Endpoint

| Endpoint        | Equivalente libpostal                                    |
| --------------- | -------------------------------------------------------- |
| `/`             | Pagina iniziale HTML con indice degli endpoint ed esempi |
| `/parse`        | `parse_address` — coppie ordinate `[{ label, value }]`   |
| `/expand`       | `expand_address` — varianti normalizzate deterministiche |
| `/openapi.json` | Documento OpenAPI 3.1 live                               |

Sia `/parse` sia `/expand` accettano query string `GET` e corpi JSON `POST`. `/parse` mappa le etichette `ComponentTag` di Mailwoman alle etichette libpostal (`street` → `road`, `locality` → `city`, `region` → `state`, …) tramite `COMPONENT_TO_LIBPOSTAL`.

La normalizzazione di Mailwoman è deterministica, quindi `/expand` restituisce l'input originale insieme alle sue forme normalizzate e con abbreviazioni espanse, anziché le ipotesi probabilistiche multivariante di libpostal.

## Integrazione nel proprio server

`createLibpostalApp` restituisce una semplice app Hono basata sullo standard web `fetch`, pronta per Node.js, Cloudflare Workers, Deno o Bun:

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

Il CORS permissivo (`Access-Control-Allow-Origin: *`) è abilitato per impostazione predefinita per i client browser. Disabilitalo con `--no-cors` (oppure `createLibpostalApp(engine, { cors: false })`) quando un reverse proxy gestisce CORS.

## Provenienza dei dati

Poiché libpostal restituisce analisi ed espansioni prive di coordinate, `@mailwoman/libpostal` non legge layer di punti di indirizzo e non serve dati OpenStreetMap. Per le interfacce di geocodifica dotate di campi di provenienza e attribuzione, consulta il [riferimento delle interfacce HTTP](https://mailwoman.post/reference/http).

## Licenza

Doppia licenza `AGPL-3.0-only OR LicenseRef-Commercial`. La licenza commerciale esonera dagli obblighi di condivisione del codice sorgente AGPL — consulta [mailwoman.post/license](https://mailwoman.post/license).
