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

# @mailwoman/api-kit

Crea API Hono conformi agli standard web con generazione live di OpenAPI 3.1/3.0.3, hosting su Node.js, risposte di errore coerenti e metriche di latenza leggere.

`@mailwoman/api-kit` fornisce l'infrastruttura HTTP condivisa utilizzata da [`@mailwoman/api`](https://www.npmjs.com/package/@mailwoman/api), [`@mailwoman/nominatim`](https://www.npmjs.com/package/@mailwoman/nominatim), [`@mailwoman/photon`](https://www.npmjs.com/package/@mailwoman/photon) e [`@mailwoman/libpostal`](https://www.npmjs.com/package/@mailwoman/libpostal). Gli schemi di dominio e le rotte restano nei pacchetti che li possiedono.

## Installazione

```sh
npm install @mailwoman/api-kit @hono/zod-openapi hono
```

## Avvio rapido

```ts
import { OpenAPIHono } from "@hono/zod-openapi"
import { attachOpenAPIDocs, serveNode } from "@mailwoman/api-kit"

const app = new OpenAPIHono()
// Register routes with app.openapi(...)

attachOpenAPIDocs(app, { title: "my-api", version: "1.0.0" })
serveNode({ fetch: app.fetch, port: 8081, hostname: "0.0.0.0" })
```

`serveNode` è l'unico punto di ingresso specifico per Node. La tua app `OpenAPIHono` rimane un semplice handler `fetch` distribuibile direttamente su Cloudflare Workers, Deno o Bun senza modifiche.

## Cosa include

- **Hosting Node (`serveNode`)** — collega qualsiasi app `fetch` conforme agli standard web a un server HTTP Node.
- **Generatori OpenAPI (`attachOpenAPIDocs`, `emitOpenAPIDocuments`)** — serve `/openapi.json` (OpenAPI 3.1) direttamente dalla tabella delle rotte attiva, oppure emette entrambi i documenti `{ v31, v30 }` per i generatori di codice 3.0.3 legacy.
- **Canonicalizzazione e limiti delle richieste** — normalizza i parametri di query GET e i body JSON POST prima della validazione, con applicazione condivisa di `bodyLimit` (`413` per payload troppo grandi).
- **Errori e metriche coerenti** — emette risposte `{ error, detail? }` tramite `errorResponse` e registra istogrammi di latenza per livello per gli endpoint `/metrics`.
- **Protezioni contro l'estrazione OSM** — utility condivise di rate-limiting, attribuzione e prevenzione dell'enumerazione per le API di geocodifica che includono layer OpenStreetMap.

## Licenza

Doppia licenza `AGPL-3.0-only OR LicenseRef-Commercial`. La licenza commerciale elimina gli obblighi di condivisione del codice sorgente previsti dalla AGPL — consulta [mailwoman.post/license](https://mailwoman.post/license).
