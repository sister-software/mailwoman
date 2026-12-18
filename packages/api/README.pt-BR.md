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

# @mailwoman/api

Sirva a API HTTP unificada do Mailwoman e APIs OGC compatíveis com padrões (Common, Features, Search e DGGS Part 1) a partir de um único aplicativo Hono leve, com documentação OpenAPI 3.1 ao vivo.

`@mailwoman/api` é independente de motor e baseado em padrões web (`fetch`), portanto o mesmo aplicativo roda em Node.js, Cloudflare Workers ou Deno. Diferentemente dos pacotes irmãos de substituição direta do Mailwoman ([`@mailwoman/nominatim`](https://www.npmjs.com/package/@mailwoman/nominatim), [`@mailwoman/photon`](https://www.npmjs.com/package/@mailwoman/photon) e [`@mailwoman/libpostal`](https://www.npmjs.com/package/@mailwoman/libpostal)), suas rotas nativas usam esquemas estritos validados com Zod e envelopes JSON consistentes.

## Instalação

```sh
npm install @mailwoman/api @mailwoman/api-kit
```

## Início rápido

```ts
import { createMailwomanAPI, type MailwomanAPIEngine } from "@mailwoman/api"
import { serveNode } from "@mailwoman/api-kit"

const engine: MailwomanAPIEngine = {
	parse: async (address, opts) => {
		/* return { input, components, tree, debug } from your Mailwoman pipeline */
	},
	geocode: async (address) => {
		/* return GeocodeResult */
	},
}

const app = createMailwomanAPI(engine)
serveNode({ fetch: app.fetch, port: 9895, hostname: "0.0.0.0" })
```

Todo método de `MailwomanAPIEngine` é opcional. Um método omitido responde `501` (`/parse`) ou `503` (`/geocode`, `/batch`, `/reverse`, `/resolve`, `/reload`). `/format` é integrado no pacote a partir de [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex) e funciona sem nenhum método de motor.

Para um servidor somente OGC, importe `createOGCApp` de `@mailwoman/api` ou `@mailwoman/api/ogc`.

## Endpoints

### Rotas nativas do Mailwoman

| Endpoint        | Método    | Corpo / query                                  | Quando o método do motor está ausente |
| --------------- | --------- | ---------------------------------------------- | ------------------------------------- |
| `/parse`        | GET, POST | `{ address, debug? }` ou `?address=`           | `501`                                 |
| `/parse/batch`  | POST      | `{ addresses: string[], debug?, input_mode? }` | `501`                                 |
| `/geocode`      | POST      | `{ address }`                                  | `503`                                 |
| `/batch`        | POST      | `{ addresses: string[] }`                      | `503`                                 |
| `/reverse`      | GET, POST | `{ lat, lon, layers?, limit? }` ou query       | `503`                                 |
| `/resolve`      | POST      | `{ tree: AddressTree, opts? }`                 | `503`                                 |
| `/reload`       | POST      | —                                              | `503`                                 |
| `/format`       | POST      | `{ components, country, options? }`            | sempre disponível                     |
| `/health`       | GET       | —                                              | `200` (status + tempo de atividade)   |
| `/metrics`      | GET       | —                                              | sempre disponível                     |
| `/openapi.json` | GET       | —                                              | sempre disponível                     |

### Rotas OGC API (Common, Features, Search, DGGS Part 1)

Montadas automaticamente quando você passa `options.ogc`:

| Endpoint                         | Método | Parâmetros de query                | Observações                 |
| -------------------------------- | ------ | ---------------------------------- | --------------------------- |
| `/`                              | GET    | `?f=json\|html`                    | Página inicial OGC          |
| `/conformance`                   | GET    | `?f=json\|html`                    | Classes de conformidade OGC |
| `/api`                           | GET    | `?f=json`                          | Documento OpenAPI 3.1 OGC   |
| `/collections`                   | GET    | `?f=json\|html`                    | Coleções registradas        |
| `/collections/{id}`              | GET    | `?f=json\|html`                    | Resumo de uma coleção       |
| `/collections/{id}/items`        | GET    | `?bbox=&limit=&offset=&f=`         | Opcional (`ogc.serveItems`) |
| `/search`                        | GET    | `?q=&collections=&bbox=&limit=&f=` | OGC API Search              |
| `/dggs`                          | GET    | `?f=json\|html`                    | Catálogo DGGS Part 1        |
| `/dggs/{dggrsId}`                | GET    | `?f=json\|html`                    | Metadados DGGRS             |
| `/dggs/{dggrsId}/zones/{zoneId}` | GET    | `?f=json\|html`                    | Resumo da zona              |

Todas as respostas de erro retornam `{ error: string, detail?: string }`. Falhas de validação de requisição são mapeadas para o mesmo envelope em vez de expor erros brutos do Zod.

## Opções

Passe um segundo argumento para `createMailwomanAPI(engine, options?)`:

- `cors` — envia cabeçalhos CORS permissivos (`Access-Control-Allow-Origin: *`, `GET, POST, OPTIONS`) por padrão. Defina como `false` atrás de um proxy reverso que controle CORS.
- `bodyLimitBytes` — limita o tamanho do corpo da requisição antes do buffer (padrão `2 MiB`, retorna `413`).
- `batchMax` — limita o comprimento de `addresses` em `POST /batch` e `POST /parse/batch` (padrão `500`, retorna `413`).
- `osmProtection` — configura limites de taxa e cotas diárias por chave (`rateLimit`), registro de enumeração sequencial de números de imóveis (`enumeration`), exclusão em lote (`excludeFromBatch`, padrão `true`) e extração personalizada da chave do cliente (`clientKey`).
- `ogc` — monta as rotas OGC API Common, Features, Search e DGGS Part 1 usando sua `OGCEngine`, `baseURL` opcional, `dggsLayerReader` opcional e `serveItems` opcional (`false` por padrão).

## Proveniência de coordenadas e salvaguardas do OpenStreetMap

Cada `GeocodeResult` informa literalmente seu registro de origem em `coordinate_source` (ou `null` para centroides administrativos, locais ou Plus Codes):

```json
{
	"resolution_tier": "address_point",
	"coordinate_source": { "source": "openstreetmap:nz", "release": "2026-08-06" }
}
```

Quando um motor conectado serve um resultado ou corroboração `openstreetmap:`, `@mailwoman/api` aplica automaticamente quatro salvaguardas sem alterar os níveis que não são OSM:

- **Limite de taxa e cota por chave:** limita cada chave de cliente a 60 resultados provenientes do OSM por minuto e 1.000 por dia (`429` com `Retry-After`).
- **Exclusão em lote:** passa `excludeOSMSources: true` em `POST /batch` e remove corroborações secundárias do OSM.
- **Atribuição HTTP e JSON:** anexa `X-Data-Attribution`, `Link: <https://www.openstreetmap.org/copyright>; rel="copyright"` e um objeto `attribution` por resultado.
- **Registro de enumeração sequencial:** rastreia números de imóveis distintos por rua em memória LRU limitada e registra avisos `osm_enumeration_suspected`.

## Métricas

`POST /geocode` e `POST /batch` registram instantâneos de tempo por meio de [`@mailwoman/api-kit`](https://www.npmjs.com/package/@mailwoman/api-kit). `GET /metrics` expõe percentis de latência ao vivo e contagens por nível.

## Licença

Licenciado duplamente sob `AGPL-3.0-only OR LicenseRef-Commercial`. O licenciamento comercial dispensa as obrigações de compartilhamento de código-fonte da AGPL — consulte [mailwoman.post/license](https://mailwoman.post/license).
