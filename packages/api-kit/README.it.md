<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-active.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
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
