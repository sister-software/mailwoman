<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-1d40bc?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/api-kit

Crie APIs Hono compatíveis com padrões web com geração ao vivo de OpenAPI 3.1/3.0.3, hospedagem em Node.js, envelopes de erro consistentes e métricas leves de latência.

`@mailwoman/api-kit` fornece a base HTTP compartilhada usada por [`@mailwoman/api`](https://www.npmjs.com/package/@mailwoman/api), [`@mailwoman/nominatim`](https://www.npmjs.com/package/@mailwoman/nominatim), [`@mailwoman/photon`](https://www.npmjs.com/package/@mailwoman/photon) e [`@mailwoman/libpostal`](https://www.npmjs.com/package/@mailwoman/libpostal). Os esquemas de domínio e as rotas permanecem nos pacotes que os possuem.

## Instalação

```sh
npm install @mailwoman/api-kit @hono/zod-openapi hono
```

## Início rápido

```ts
import { OpenAPIHono } from "@hono/zod-openapi"
import { attachOpenAPIDocs, serveNode } from "@mailwoman/api-kit"

const app = new OpenAPIHono()
// Register routes with app.openapi(...)

attachOpenAPIDocs(app, { title: "my-api", version: "1.0.0" })
serveNode({ fetch: app.fetch, port: 8081, hostname: "0.0.0.0" })
```

`serveNode` é o único ponto de entrada específico para Node. Sua aplicação `OpenAPIHono` continua sendo um handler `fetch` padrão que pode ser implantado diretamente no Cloudflare Workers, Deno ou Bun sem modificações.

## O que está incluído

- **Hospedagem em Node (`serveNode`)** — conecta qualquer aplicação `fetch` compatível com padrões web a um servidor HTTP do Node.
- **Emissores OpenAPI (`attachOpenAPIDocs`, `emitOpenAPIDocuments`)** — serve `/openapi.json` (OpenAPI 3.1) diretamente da sua tabela de rotas ativa ou emite ambos os documentos `{ v31, v30 }` para geradores de código 3.0.3 legados.
- **Canonicalização e limites de requisição** — normaliza parâmetros de consulta GET e corpos JSON POST antes da validação, com aplicação compartilhada de `bodyLimit` (`413` para payloads acima do limite).
- **Erros e métricas consistentes** — emite envelopes `{ error, detail? }` via `errorResponse` e registra histogramas de latência por camada para endpoints `/metrics`.
- **Proteções contra extração do OSM** — utilitários compartilhados de limitação de taxa, atribuição e prevenção de enumeração para APIs de geocodificação que incorporam camadas do OpenStreetMap.

## Licença

Licenciamento duplo sob `AGPL-3.0-only OR LicenseRef-Commercial`. A licença comercial dispensa as obrigações de compartilhamento de código-fonte da AGPL — veja [mailwoman.post/license](https://mailwoman.post/license).
