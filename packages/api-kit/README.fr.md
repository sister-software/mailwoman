<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-1d40bc?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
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
