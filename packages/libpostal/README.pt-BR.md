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

# @mailwoman/libpostal

Execute uma API HTTP `/parse` e `/expand` compatível com libpostal sobre o analisador neural de endereços do Mailwoman, sem toolchain C, compilação nativa da `libpostal` nem dicionário geográfico.

Inicie o servidor com um único comando e aponte clientes HTTP `libpostal` existentes diretamente para ele.

## Início rápido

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

Ou instale em um projeto Node.js:

```sh
npm install @mailwoman/libpostal @mailwoman/api-kit
```

## Endpoints

| Endpoint        | Equivalente na libpostal                                  |
| --------------- | --------------------------------------------------------- |
| `/`             | Página inicial HTML com índice de endpoints e exemplos    |
| `/parse`        | `parse_address` — pares ordenados `[{ label, value }]`    |
| `/expand`       | `expand_address` — variantes normalizadas determinísticas |
| `/openapi.json` | Documento OpenAPI 3.1 ao vivo                             |

Tanto `/parse` quanto `/expand` aceitam query strings `GET` e corpos JSON `POST`. `/parse` mapeia os rótulos `ComponentTag` do Mailwoman para rótulos da libpostal (`street` → `road`, `locality` → `city`, `region` → `state`, …) por meio de `COMPONENT_TO_LIBPOSTAL`.

A normalização do Mailwoman é determinística; portanto, `/expand` retorna a entrada original junto com suas formas normalizadas e com abreviações expandidas, em vez das hipóteses probabilísticas com múltiplas variantes da libpostal.

## Incorporação no seu próprio servidor

`createLibpostalApp` retorna uma aplicação Hono baseada no padrão web `fetch`, pronta para Node.js, Cloudflare Workers, Deno ou Bun:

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

CORS permissivo (`Access-Control-Allow-Origin: *`) vem ativado por padrão para clientes em navegador. Desative-o com `--no-cors` (ou `createLibpostalApp(engine, { cors: false })`) quando um proxy reverso gerenciar CORS.

## Proveniência dos dados

Como a libpostal retorna análises e expansões sem coordenadas, `@mailwoman/libpostal` não lê camadas de pontos de endereço nem serve dados do OpenStreetMap. Para interfaces de geocodificação com campos de proveniência e atribuição, consulte a [referência de interfaces HTTP](https://mailwoman.post/reference/http).

## Licença

Licenciamento duplo sob `AGPL-3.0-only OR LicenseRef-Commercial`. A licença comercial dispensa as obrigações de compartilhamento de código-fonte da AGPL — veja [mailwoman.post/license](https://mailwoman.post/license).
