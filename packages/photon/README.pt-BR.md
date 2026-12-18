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

# @mailwoman/photon

Sirva uma API de preenchimento automático e geocodificação reversa compatível com Photon sobre o Mailwoman retornando respostas GeoJSON `FeatureCollection` — sem precisar de Elasticsearch.

Coloque `@mailwoman/photon` atrás de widgets de busca em mapas como `leaflet-control-geocoder` ou [`@mailwoman/maplibre-geocoder`](https://www.npmjs.com/package/@mailwoman/maplibre-geocoder), ou combine-o com [`@mailwoman/nominatim`](https://www.npmjs.com/package/@mailwoman/nominatim) para consultas estruturadas.

## Início rápido

Baixe o dicionário geográfico mundial de lugares uma vez e depois inicie o servidor:

```sh
MAILWOMAN_DATA_ROOT="${MAILWOMAN_DATA_ROOT:-/tmp/mailwoman-data}" \
  npx mailwoman data pull places

MAILWOMAN_DATA_ROOT="${MAILWOMAN_DATA_ROOT:-/tmp/mailwoman-data}" \
  npx @mailwoman/photon serve --port 2322
```

Teste consultas diretas e reversas na hora:

```sh
curl "http://localhost:2322/api?q=1600+penn&limit=5&lat=38.9&lon=-77"
curl "http://localhost:2322/reverse?lat=38.8977&lon=-77.0365"
```

Quer experimentar antes de hospedar por conta própria? Teste no endpoint hospedado de avaliação em [https://photon.mailwoman.post](https://photon.mailwoman.post).

Ou instale em um projeto Node.js:

```sh
npm install @mailwoman/photon @mailwoman/api-kit
```

## Endpoints

| Endpoint        | Comportamento                                                       |
| --------------- | ------------------------------------------------------------------- |
| `/`             | Página inicial HTML com índice de endpoints e consultas de exemplo  |
| `/api`          | Geocodificação direta e type-ahead como GeoJSON `FeatureCollection` |
| `/reverse`      | Consulta reversa por `lat`/`lon` como GeoJSON `FeatureCollection`   |
| `/openapi.json` | Documento OpenAPI 3.1 ao vivo                                       |

As consultas passam pela camada de preenchimento automático FST e pelo pipeline de análise e resolução do Mailwoman.

## Incorporação no seu próprio servidor

`@mailwoman/photon` expõe uma aplicação Hono baseada no padrão web `fetch`:

```ts
import { serveNode } from "@mailwoman/api-kit"
import { createPhotonApp, type PhotonEngine } from "@mailwoman/photon"

const engine: PhotonEngine = {/* search, reverse — backed by your Mailwoman pipeline */}

const app = createPhotonApp(engine)
serveNode({ fetch: app.fetch, port: 2322, hostname: "0.0.0.0" })
```

CORS permissivo (`Access-Control-Allow-Origin: *`) vem ativado por padrão para widgets de mapa no navegador. Desative com `--no-cors` (ou `createPhotonApp(engine, { cors: false })`) quando um proxy reverso gerenciar os cabeçalhos CORS.

## Proveniência de coordenadas e atribuição OSM

Recursos principais resolvidos a partir de um registro de pontos de endereço ou de interpolação de vias incluem uma propriedade `mailwoman.coordinate_source`. Quando um operador anexa camadas locais do OpenStreetMap em `$MAILWOMAN_DATA_ROOT/db/osm/`, os recursos afetados também incluem `mailwoman.attribution` (`© OpenStreetMap contributors, ODbL 1.0, https://www.openstreetmap.org/copyright`) para controles de atribuição no mapa. Implantações sem camadas OSM nunca emitem dados ou atribuição do OSM. Consulte a [referência de interfaces HTTP](https://mailwoman.post/reference/http).

## Licença

Licenciamento duplo sob `AGPL-3.0-only OR LicenseRef-Commercial`. A licença comercial dispensa as obrigações de compartilhamento de código-fonte da AGPL — veja [mailwoman.post/license](https://mailwoman.post/license).
