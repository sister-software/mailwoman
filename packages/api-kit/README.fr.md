<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-active.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/api-kit

Concevez des API Hono conformes aux standards du web avec génération OpenAPI 3.1/3.0.3 à la volée, hébergement Node.js, enveloppes d'erreur homogènes et métriques de latence légères.

`@mailwoman/api-kit` fournit la plomberie HTTP partagée utilisée par [`@mailwoman/api`](https://www.npmjs.com/package/@mailwoman/api), [`@mailwoman/nominatim`](https://www.npmjs.com/package/@mailwoman/nominatim), [`@mailwoman/photon`](https://www.npmjs.com/package/@mailwoman/photon) et [`@mailwoman/libpostal`](https://www.npmjs.com/package/@mailwoman/libpostal). Les schémas métier et les routes restent dans les paquets qui en sont propriétaires.

## Installation

```sh
npm install @mailwoman/api-kit @hono/zod-openapi hono
```

## Démarrage rapide

```ts
import { OpenAPIHono } from "@hono/zod-openapi"
import { attachOpenAPIDocs, serveNode } from "@mailwoman/api-kit"

const app = new OpenAPIHono()
// Register routes with app.openapi(...)

attachOpenAPIDocs(app, { title: "my-api", version: "1.0.0" })
serveNode({ fetch: app.fetch, port: 8081, hostname: "0.0.0.0" })
```

`serveNode` est le seul point d'entrée spécifique à Node. Votre application `OpenAPIHono` reste un simple gestionnaire `fetch` qui se déploie directement sur Cloudflare Workers, Deno ou Bun sans modification.

## Contenu

- **Hébergement Node (`serveNode`)** — relie toute application `fetch` conforme aux standards web à un serveur HTTP Node.
- **Émetteurs OpenAPI (`attachOpenAPIDocs`, `emitOpenAPIDocuments`)** — sert `/openapi.json` (OpenAPI 3.1) directement depuis votre table de routes active, ou émet les deux documents `{ v31, v30 }` pour les générateurs de code 3.0.3 existants.
- **Canonicalisation et limites de requêtes** — normalise les paramètres de requête GET et les corps JSON POST avant validation, avec application partagée de `bodyLimit` (`413` pour les charges utiles trop volumineuses).
- **Erreurs et métriques homogènes** — émet des enveloppes `{ error, detail? }` via `errorResponse` et enregistre des histogrammes de latence par palier pour les points de terminaison `/metrics`.
- **Protections contre l'extraction OSM** — utilitaires partagés de limitation de débit, d'attribution et de contrôle d'énumération pour les API de géocodage intégrant des couches OpenStreetMap.

## Licence

Double licence `AGPL-3.0-only OR LicenseRef-Commercial`. La licence commerciale lève les obligations de partage du code source liées à l'AGPL — voir [mailwoman.post/license](https://mailwoman.post/license).
